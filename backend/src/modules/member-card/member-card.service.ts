import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withRlsRole } from '../../core/kernel/db/rls';
import { withTransaction } from '../../core/kernel/db/tx';
import { ExtensionRegistry, type StoredValueProvider, type StoredValueRef } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';

const ROLE = 'mod_member_card_rls';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOPUP_ROLES = new Set(['owner', 'manager', 'front_desk']);
const ADJUST_ROLES = new Set(['owner', 'manager']);

interface LedgerRow {
  id: string;
  entry_type: string;
  amount_fen: string;
  balance_after_fen: string;
  ref_type: string | null;
  ref_id: string | null;
  reason: string | null;
  created_at: Date;
}

interface Entry {
  type: 'topup' | 'adjustment' | 'charge' | 'refund' | 'settlement';
  amountFen: number;
  refType?: string;
  refId?: string;
  reason?: string | null;
  actorMembershipId?: string;
  idempotencyKey?: string;
  requestHash?: string;
}

/** Venue stored-money balance. The ledger is append-only; the account row is the lock and the running total. */
@Injectable()
export class MemberCardService implements OnModuleInit, StoredValueProvider {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerStoredValue(this);
    this.extensions.registerAccountClosure({ onAccountClosing: (client, closing) => this.recordClosure(client, closing) });
  }

  async balanceFen(tenantId: string, userId: string): Promise<number> {
    const rows = await this.pool.query<{ balance_fen: string }>(
      `SELECT balance_fen FROM mod_member_card.account WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId],
    );
    return Number(rows.rows[0]?.balance_fen ?? 0);
  }

  async charge(client: PoolClient, ref: StoredValueRef, amountFen: number): Promise<void> {
    await withRlsRole(client, ROLE, ref.tenantId, async () => {
      await this.post(client, ref.tenantId, ref.userId, { type: 'charge', amountFen: -amountFen, refType: ref.refType, refId: ref.refId });
    });
  }

  async settle(client: PoolClient, ref: StoredValueRef, deltaFen: number): Promise<void> {
    if (deltaFen === 0) return;
    await withRlsRole(client, ROLE, ref.tenantId, async () => {
      await this.post(client, ref.tenantId, ref.userId, { type: 'settlement', amountFen: -deltaFen, refType: ref.refType, refId: ref.refId });
    });
  }

  async refundAll(client: PoolClient, ref: StoredValueRef): Promise<number> {
    return withRlsRole(client, ROLE, ref.tenantId, async () => {
      // The account lock comes first so two returns of the same booking cannot both see the money as held.
      await this.lockAccount(client, ref.tenantId, ref.userId);
      const held = await client.query<{ net: string }>(
        `SELECT COALESCE(-SUM(amount_fen), 0) AS net FROM mod_member_card.ledger
         WHERE tenant_id = $1 AND user_id = $2 AND ref_type = $3 AND ref_id = $4`,
        [ref.tenantId, ref.userId, ref.refType, ref.refId],
      );
      const amountFen = Number(held.rows[0]?.net ?? 0);
      if (amountFen <= 0) return 0;
      await this.post(client, ref.tenantId, ref.userId, { type: 'refund', amountFen, refType: ref.refType, refId: ref.refId });
      return amountFen;
    });
  }

  private async recordClosure(
    client: PoolClient,
    closing: { userId: string; displayName: string | null; phoneMasked: string | null },
  ): Promise<void> {
    const accounts = await client.query<{ tenant_id: string; balance_fen: string }>(
      `SELECT tenant_id, balance_fen FROM mod_member_card.account WHERE user_id = $1 ORDER BY tenant_id FOR UPDATE`,
      [closing.userId],
    );
    for (const account of accounts.rows) {
      const balanceFen = Number(account.balance_fen);
      // Name and masked phone are kept only where money is owed now. A later refund still lists the card.
      const owed = balanceFen > 0;
      await withRlsRole(client, ROLE, account.tenant_id, async () => {
        await client.query(
          `INSERT INTO mod_member_card.closed_account (tenant_id, user_id, display_name, phone_masked, balance_at_closure_fen)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [account.tenant_id, closing.userId, owed ? closing.displayName : null, owed ? closing.phoneMasked : null, balanceFen],
        );
        if (!owed) return;
        await this.audit.append({
          actorType: 'system',
          actorId: 'identity.deletion_job',
          action: 'member_card.account_closed_with_balance',
          targetType: 'member_card',
          targetId: closing.userId,
          metadata: { tenantId: account.tenant_id, owedFen: balanceFen },
          client,
        });
      });
    }
  }

  /** Cards of deleted accounts that still hold money. Staff pay it out and record a negative adjustment. */
  async closedAccounts(actor: TenantContext): Promise<{ accounts: Record<string, unknown>[] }> {
    if (!ADJUST_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const rows = await this.pool.query<{ user_id: string; display_name: string | null; phone_masked: string | null; balance_fen: string; closed_at: Date }>(
      `SELECT c.user_id, c.display_name, c.phone_masked, a.balance_fen, c.closed_at
       FROM mod_member_card.closed_account AS c
       JOIN mod_member_card.account AS a ON a.tenant_id = c.tenant_id AND a.user_id = c.user_id
       WHERE c.tenant_id = $1 AND a.balance_fen > 0 ORDER BY c.closed_at, c.user_id`,
      [actor.tenantId],
    );
    return {
      accounts: rows.rows.map((row) => ({
        userId: row.user_id,
        displayName: row.display_name,
        phoneMasked: row.phone_masked,
        owedFen: Number(row.balance_fen),
        closedAt: row.closed_at.toISOString(),
      })),
    };
  }

  async mine(userId: string): Promise<{ cards: Record<string, unknown>[] }> {
    const rows = await this.pool.query<{ tenant_id: string; balance_fen: string; display_name: string }>(
      `SELECT a.tenant_id, a.balance_fen, m.display_name
       FROM mod_member_card.account AS a JOIN core_tenancy.merchant AS m ON m.id = a.tenant_id
       WHERE a.user_id = $1 ORDER BY m.display_name, a.tenant_id`,
      [userId],
    );
    const cards: Record<string, unknown>[] = [];
    for (const row of rows.rows) {
      cards.push({
        tenantId: row.tenant_id,
        tenantName: row.display_name,
        balanceFen: Number(row.balance_fen),
        entries: await this.entries(row.tenant_id, userId),
      });
    }
    return { cards };
  }

  async account(actor: TenantContext, userId: string): Promise<Record<string, unknown>> {
    if (!TOPUP_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    return {
      userId,
      balanceFen: await this.balanceFen(actor.tenantId, userId),
      entries: await this.entries(actor.tenantId, userId),
    };
  }

  topUp(actor: TenantContext, userId: string, key: string, input: { amountFen: number; note?: string }): Promise<Record<string, unknown>> {
    if (!TOPUP_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    return this.staffEntry(actor, userId, key, 'topup', input.amountFen, input.note ?? null);
  }

  adjust(actor: TenantContext, userId: string, key: string, input: { amountFen: number; reason: string }): Promise<Record<string, unknown>> {
    if (!ADJUST_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    return this.staffEntry(actor, userId, key, 'adjustment', input.amountFen, input.reason);
  }

  /**
   * The one opening balance an account brings from a venue's old records, inside the caller's transaction.
   * An adjustment, so it is never counted as money received.
   */
  async importOpening(client: PoolClient, actor: TenantContext, userId: string, amountFen: number): Promise<'created' | 'unchanged' | 'conflict'> {
    if (!ADJUST_ROLES.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    if (userId === actor.userId && actor.role !== 'owner') throw new ApiException(403, 'FORBIDDEN');
    const key = `opening:${userId}`;
    return withRlsRole(client, ROLE, actor.tenantId, async () => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`member-card:${actor.tenantId}:${key}`]);
      const existing = await client.query<{ amount_fen: string }>(
        `SELECT amount_fen FROM mod_member_card.ledger WHERE tenant_id = $1 AND idempotency_key = $2`,
        [actor.tenantId, key],
      );
      if (existing.rows[0]) return Number(existing.rows[0].amount_fen) === amountFen ? 'unchanged' : 'conflict';
      const entry = await this.post(client, actor.tenantId, userId, {
        type: 'adjustment',
        amountFen,
        reason: 'opening balance import',
        actorMembershipId: actor.membershipId,
        idempotencyKey: key,
      });
      await this.audit.append({
        actorType: 'staff',
        actorId: actor.userId,
        action: 'member_card.opening_import',
        targetType: 'member_card',
        targetId: userId,
        metadata: { tenantId: actor.tenantId, amountFen, balanceAfterFen: entry.balanceFen },
        client,
      });
      return 'created';
    });
  }

  private async staffEntry(
    actor: TenantContext,
    userId: string,
    rawKey: string,
    type: 'topup' | 'adjustment',
    amountFen: number,
    reason: string | null,
  ): Promise<Record<string, unknown>> {
    const key = rawKey.trim().toLowerCase();
    if (!UUID_RE.test(key)) throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
    await this.tenancy.assertOperational(actor.tenantId);
    // Staff below owner cannot credit their own card.
    if (amountFen > 0 && userId === actor.userId && actor.role !== 'owner') throw new ApiException(403, 'FORBIDDEN');
    // A deleted account can only be paid out, never credited.
    const user = await this.pool.query(`SELECT 1 FROM core_identity.users WHERE id = $1 AND ($2 OR anonymized_at IS NULL)`, [
      userId,
      amountFen < 0,
    ]);
    if ((user.rowCount ?? 0) === 0) throw new ApiException(404, 'CUSTOMER_NOT_FOUND');
    const requestHash = createHash('sha256').update(JSON.stringify([userId, type, amountFen, reason])).digest('hex');
    return withTransaction(this.pool, (client) =>
      withRlsRole(client, ROLE, actor.tenantId, async () => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`member-card:${actor.tenantId}:${key}`]);
        const existing = await client.query<{ id: string; request_hash: string; balance_after_fen: string }>(
          `SELECT id, request_hash, balance_after_fen FROM mod_member_card.ledger WHERE tenant_id = $1 AND idempotency_key = $2`,
          [actor.tenantId, key],
        );
        const found = existing.rows[0];
        if (found) {
          if (found.request_hash !== requestHash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
          return { entryId: found.id, userId, amountFen, balanceFen: Number(found.balance_after_fen) };
        }
        const entry = await this.post(client, actor.tenantId, userId, {
          type,
          amountFen,
          reason,
          actorMembershipId: actor.membershipId,
          idempotencyKey: key,
          requestHash,
        });
        await this.audit.append({
          actorType: 'staff',
          actorId: actor.userId,
          action: `member_card.${type}`,
          targetType: 'member_card',
          targetId: userId,
          metadata: { tenantId: actor.tenantId, membershipId: actor.membershipId, amountFen, reason, balanceAfterFen: entry.balanceFen },
          client,
        });
        return { entryId: entry.id, userId, amountFen, balanceFen: entry.balanceFen };
      }),
    );
  }

  private async lockAccount(client: PoolClient, tenantId: string, userId: string): Promise<number> {
    await client.query(`INSERT INTO mod_member_card.account (tenant_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [tenantId, userId]);
    const rows = await client.query<{ balance_fen: string }>(
      `SELECT balance_fen FROM mod_member_card.account WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`,
      [tenantId, userId],
    );
    return Number(rows.rows[0]?.balance_fen ?? 0);
  }

  private async post(client: PoolClient, tenantId: string, userId: string, entry: Entry): Promise<{ id: string; balanceFen: number }> {
    const balanceFen = (await this.lockAccount(client, tenantId, userId)) + entry.amountFen;
    if (balanceFen < 0) throw new ApiException(409, 'INSUFFICIENT_BALANCE');
    await client.query(`UPDATE mod_member_card.account SET balance_fen = $3, updated_at = now() WHERE tenant_id = $1 AND user_id = $2`, [
      tenantId,
      userId,
      balanceFen,
    ]);
    const id = randomUUID();
    await client.query(
      `INSERT INTO mod_member_card.ledger
        (id, tenant_id, user_id, entry_type, amount_fen, balance_after_fen, ref_type, ref_id, reason, actor_membership_id,
         idempotency_key, request_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        tenantId,
        userId,
        entry.type,
        entry.amountFen,
        balanceFen,
        entry.refType ?? null,
        entry.refId ?? null,
        entry.reason ?? null,
        entry.actorMembershipId ?? null,
        entry.idempotencyKey ?? null,
        entry.requestHash ?? null,
      ],
    );
    return { id, balanceFen };
  }

  private async entries(tenantId: string, userId: string): Promise<Record<string, unknown>[]> {
    const rows = await this.pool.query<LedgerRow>(
      `SELECT id, entry_type::text AS entry_type, amount_fen, balance_after_fen, ref_type, ref_id, reason, created_at
       FROM mod_member_card.ledger WHERE tenant_id = $1 AND user_id = $2 ORDER BY seq DESC LIMIT 50`,
      [tenantId, userId],
    );
    return rows.rows.map((row) => ({
      id: row.id,
      type: row.entry_type,
      amountFen: Number(row.amount_fen),
      balanceAfterFen: Number(row.balance_after_fen),
      refType: row.ref_type,
      refId: row.ref_id,
      reason: row.reason,
      createdAt: row.created_at.toISOString(),
    }));
  }
}
