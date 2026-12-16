import type { Pool } from 'pg';

/**
 * Stored value and package use. Money is revenue when it is received (orders and card top-ups), so what is
 * later spent from a card or a package is listed here as redemption and never added to cash.
 */
export interface PrepaidDay {
  date: string;
  cardTopUpFen: number;
  cardAdjustmentFen: number;
  cardRedeemedFen: number;
  packageSessionsRedeemed: number;
  packageRedeemedValueFen: number;
}

const DAY = `(l.created_at AT TIME ZONE 'Asia/Shanghai')::date`;

export async function readPrepaid(
  pool: Pool,
  tenantId: string,
  from: string,
  to: string,
  orders: { platform: number; frontDesk: number },
): Promise<Omit<PrepaidDay, 'date'> & { cashReceivedFen: number; days: PrepaidDay[] }> {
  const found = await pool.query<{ card: boolean; packages: boolean }>(
    `SELECT to_regclass('mod_member_card.ledger') IS NOT NULL AS card,
            to_regclass('mod_packages.package_ledger') IS NOT NULL AS packages`,
  );
  const days = new Map<string, PrepaidDay>();
  const day = (date: string): PrepaidDay => {
    const current = days.get(date) ?? {
      date,
      cardTopUpFen: 0,
      cardAdjustmentFen: 0,
      cardRedeemedFen: 0,
      packageSessionsRedeemed: 0,
      packageRedeemedValueFen: 0,
    };
    days.set(date, current);
    return current;
  };
  if (found.rows[0]?.card) {
    const rows = await pool.query<{ date: string; topup: string; adjusted: string; redeemed: string }>(
      `SELECT ${DAY}::text AS date,
              COALESCE(SUM(amount_fen) FILTER (WHERE entry_type = 'topup'), 0) AS topup,
              COALESCE(SUM(amount_fen) FILTER (WHERE entry_type = 'adjustment'
                AND idempotency_key IS DISTINCT FROM 'opening:' || user_id::text), 0) AS adjusted,
              COALESCE(-SUM(amount_fen) FILTER (WHERE entry_type IN ('charge', 'refund', 'settlement')), 0) AS redeemed
       FROM mod_member_card.ledger AS l
       WHERE tenant_id = $1 AND ${DAY} BETWEEN $2::date AND $3::date
       GROUP BY 1`,
      [tenantId, from, to],
    );
    for (const row of rows.rows) {
      const current = day(row.date);
      current.cardTopUpFen = Number(row.topup);
      current.cardAdjustmentFen = Number(row.adjusted);
      current.cardRedeemedFen = Number(row.redeemed);
    }
  }
  if (found.rows[0]?.packages) {
    const rows = await pool.query<{ date: string; sessions: string; value: string }>(
      `SELECT ${DAY}::text AS date, -SUM(l.session_delta) AS sessions,
              -SUM(l.session_delta * (p.price_fen / p.session_count)) AS value
       FROM mod_packages.package_ledger AS l
       JOIN mod_packages.member_package AS mp ON mp.id = l.member_package_id
       JOIN mod_packages.package_product AS p ON p.id = mp.product_id
       WHERE l.tenant_id = $1 AND l.entry_type::text IN ('debit', 'reversal') AND ${DAY} BETWEEN $2::date AND $3::date
       GROUP BY 1`,
      [tenantId, from, to],
    );
    for (const row of rows.rows) {
      const current = day(row.date);
      current.packageSessionsRedeemed = Number(row.sessions);
      current.packageRedeemedValueFen = Number(row.value);
    }
  }
  const list = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  const sum = (key: Exclude<keyof PrepaidDay, 'date'>) => list.reduce((total, item) => total + item[key], 0);
  return {
    cardTopUpFen: sum('cardTopUpFen'),
    cardAdjustmentFen: sum('cardAdjustmentFen'),
    cardRedeemedFen: sum('cardRedeemedFen'),
    packageSessionsRedeemed: sum('packageSessionsRedeemed'),
    packageRedeemedValueFen: sum('packageRedeemedValueFen'),
    cashReceivedFen: orders.platform + orders.frontDesk + sum('cardTopUpFen'),
    days: list,
  };
}
