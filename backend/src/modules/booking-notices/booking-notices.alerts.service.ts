import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { withRlsRole } from '../../core/kernel/db/rls';
import { withTransaction } from '../../core/kernel/db/tx';
import type { TenantContext } from '../../core/tenancy/tenancy.types';

const RLS_ROLE = 'mod_booking_notices_rls';

export interface MerchantAlert {
  seq: number;
  kind: string;
  refType: string;
  refId: string;
  locationName: string;
  itemName: string;
  startsAt: string;
  createdAt: string;
  read: boolean;
}

export interface MerchantAlertList {
  items: MerchantAlert[];
  unreadCount: number;
  unreadNewCount: number;
  latestSeq: number;
}

/** The venue's own feed, always read under its row level security role. */
@Injectable()
export class MerchantAlertsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async list(actor: TenantContext, after: number, limit: number): Promise<MerchantAlertList> {
    return this.scoped(actor, async (client) => {
      const counts = await client.query<{ unread: number; unread_new: number; latest: string; read_seq: string }>(
        `WITH mine AS (
           SELECT COALESCE((SELECT last_read_seq FROM mod_booking_notices.merchant_alert_read
                            WHERE tenant_id = $1 AND user_id = $2), 0) AS read_seq
         )
         SELECT count(a.seq) FILTER (WHERE a.seq > mine.read_seq)::int AS unread,
                count(a.seq) FILTER (WHERE a.seq > mine.read_seq AND a.kind = 'new')::int AS unread_new,
                COALESCE(max(a.seq), 0) AS latest, mine.read_seq
         FROM mine LEFT JOIN mod_booking_notices.merchant_alert AS a ON a.tenant_id = $1
         GROUP BY mine.read_seq`,
        [actor.tenantId, actor.userId],
      );
      const rows = await client.query<{
        seq: string;
        kind: string;
        ref_type: string;
        ref_id: string;
        location_name: string;
        item_name: string;
        starts_at: Date;
        created_at: Date;
      }>(
        `SELECT seq, kind, ref_type, ref_id, location_name, item_name, starts_at, created_at
         FROM mod_booking_notices.merchant_alert
         WHERE tenant_id = $1 AND seq > $2
         ORDER BY seq DESC LIMIT $3`,
        [actor.tenantId, after, limit],
      );
      const head = counts.rows[0];
      const readSeq = Number(head?.read_seq ?? 0);
      return {
        items: rows.rows.map((row) => ({
          seq: Number(row.seq),
          kind: row.kind,
          refType: row.ref_type,
          refId: row.ref_id,
          locationName: row.location_name,
          itemName: row.item_name,
          startsAt: row.starts_at.toISOString(),
          createdAt: row.created_at.toISOString(),
          read: Number(row.seq) <= readSeq,
        })),
        unreadCount: head?.unread ?? 0,
        unreadNewCount: head?.unread_new ?? 0,
        latestSeq: Number(head?.latest ?? 0),
      };
    });
  }

  /** Read position only moves forward, and never past what this venue has. */
  async markRead(actor: TenantContext, upTo: number): Promise<{ unreadCount: number }> {
    await this.scoped(actor, (client) =>
      client.query(
        `INSERT INTO mod_booking_notices.merchant_alert_read (tenant_id, user_id, last_read_seq)
         SELECT $1, $2, LEAST($3::bigint, COALESCE(max(seq), 0)) FROM mod_booking_notices.merchant_alert WHERE tenant_id = $1
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET
           last_read_seq = GREATEST(merchant_alert_read.last_read_seq, EXCLUDED.last_read_seq), updated_at = now()`,
        [actor.tenantId, actor.userId, upTo],
      ),
    );
    const { unreadCount } = await this.list(actor, 0, 1);
    return { unreadCount };
  }

  private scoped<T>(actor: TenantContext, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, (client) => withRlsRole(client, RLS_ROLE, actor.tenantId, () => fn(client)));
  }
}
