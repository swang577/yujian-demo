import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { IdentityService } from '../../core/identity/identity.service';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { parseCsv, parseXlsx, SpreadsheetError, toCsv, toXlsx } from '../../core/kernel/files/spreadsheet';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { sha256Hex, shanghaiDay } from '../../core/kernel/security/hash';
import { TenancyService } from '../../core/tenancy/tenancy.service';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { MemberCardService } from '../member-card/member-card.service';
import { PackagesService } from '../packages/packages.service';
import { COLUMNS, MAX_IMPORT_ROWS, parseRows, type ImportRow, type RowError } from './member-import.policy';

const IMPORTERS = new Set(['owner', 'manager']);
type Outcome = 'created' | 'unchanged' | null;

interface RowResult {
  row: number;
  account: 'new' | 'existing';
  member: 'new' | 'existing';
  package: Outcome;
  card: Outcome;
}

/** A rejected row. It rolls back to the row's savepoint and is reported; the rest of the file is still checked. */
class RowRejected extends Error {
  constructor(readonly column: RowError['column'], readonly code: string, message: string) {
    super(message);
  }
}

@Injectable()
export class MemberImportService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(PackagesService) private readonly packages: PackagesService,
    @Inject(MemberCardService) private readonly cards: MemberCardService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async template(actor: TenantContext, format = 'xlsx'): Promise<{ filename: string; contentType: string; body: Buffer }> {
    if (!IMPORTERS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    const header = COLUMNS.map((column) => column.header);
    if (format === 'csv') {
      return { filename: 'members-template.csv', contentType: 'text/csv; charset=utf-8', body: Buffer.from(toCsv([header]), 'utf8') };
    }
    if (format !== 'xlsx') throw new ApiException(400, 'VALIDATION_FAILED');
    const products = await this.products(this.pool, actor.tenantId);
    return {
      filename: 'members-template.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: toXlsx([
        { name: '会员导入', rows: [header] },
        {
          name: '说明',
          rows: [['列', '怎么填'], ...COLUMNS.map((column) => [column.header, column.note]), [], ['在售课包名称'], ...products.map((p) => [p.name])],
        },
      ]),
    };
  }

  async run(actor: TenantContext, input: { format: 'xlsx' | 'csv'; fileBase64: string; dryRun: boolean }): Promise<Record<string, unknown>> {
    if (!IMPORTERS.has(actor.role)) throw new ApiException(403, 'FORBIDDEN');
    await this.tenancy.assertOperational(actor.tenantId);
    await this.limits.hit(`member-import:${actor.tenantId}`, 20, 60 * 60 * 1000, 'RATE_LIMITED');
    const bytes = Buffer.from(input.fileBase64, 'base64');
    let sheet: string[][];
    try {
      sheet = input.format === 'xlsx' ? parseXlsx(bytes) : parseCsv(bytes);
    } catch (error) {
      if (error instanceof SpreadsheetError) throw new ApiException(400, 'IMPORT_FILE_INVALID');
      throw error;
    }
    const parsed = parseRows(sheet, shanghaiDay());
    if (parsed === 'BAD_HEADER') throw new ApiException(400, 'IMPORT_FILE_INVALID');
    const total = parsed.rows.length + new Set(parsed.errors.filter((error) => error.row > 1).map((error) => error.row)).size;
    if (total === 0 || total > MAX_IMPORT_ROWS) throw new ApiException(400, 'IMPORT_FILE_INVALID');

    const errors: RowError[] = [...parsed.errors];
    const results: RowResult[] = [];
    const client = await this.pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      // One import at a time per venue, so two uploads of the same file cannot both see a record as new.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`member-import:${actor.tenantId}`]);
      const products = await this.products(client, actor.tenantId);
      for (const row of parsed.rows) {
        await client.query('SAVEPOINT import_row');
        try {
          results.push(await this.apply(client, actor, products, row));
          await client.query('RELEASE SAVEPOINT import_row');
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT import_row');
          errors.push(rowError(row.row, error));
        }
      }
      if (!input.dryRun && errors.length === 0) {
        await this.audit.append({
          actorType: 'staff',
          actorId: actor.userId,
          action: 'member_import.committed',
          targetType: 'merchant',
          targetId: actor.tenantId,
          metadata: { tenantId: actor.tenantId, fileSha256: sha256Hex(input.fileBase64), ...summaryOf(parsed.rows, results) },
          client,
        });
        await client.query('COMMIT');
        committed = true;
      }
    } finally {
      if (!committed) await client.query('ROLLBACK');
      client.release();
    }
    // A check answers "does this phone have an account", so it is recorded as well as an import.
    if (!committed) {
      await this.audit.append({
        actorType: 'staff',
        actorId: actor.userId,
        action: 'member_import.checked',
        targetType: 'merchant',
        targetId: actor.tenantId,
        metadata: { tenantId: actor.tenantId, rows: total, errorRows: new Set(errors.map((error) => error.row)).size },
      });
    }
    errors.sort((a, b) => a.row - b.row);
    return {
      dryRun: input.dryRun,
      committed,
      summary: { rows: total, errorRows: new Set(errors.map((error) => error.row)).size, ...summaryOf(parsed.rows, results) },
      errors,
      rows: results,
    };
  }

  private async apply(
    client: PoolClient,
    actor: TenantContext,
    products: { id: string; name: string }[],
    row: ImportRow,
  ): Promise<RowResult> {
    let productId: string | null = null;
    if (row.package) {
      const matches = products.filter((product) => product.name.trim() === row.package?.name);
      if (matches.length !== 1) {
        throw new RowRejected('package_name', 'PACKAGE_UNKNOWN', matches.length ? '有多个同名在售课包' : '本场馆没有这个在售课包');
      }
      productId = matches[0]!.id;
    }
    const accountName = row.who === 'self' ? row.name : (row.guardianName ?? undefined);
    const account = await this.identity.ensureUserByPhone(client, row.phone, accountName);
    if (account.userId === actor.userId && actor.role !== 'owner' && (row.package || row.cardFen)) {
      throw new RowRejected('phone', 'OWN_ACCOUNT', '不能给自己的账户导入余额');
    }
    const member = await this.ensureMember(client, account.userId, row);
    let packageOutcome: Outcome = null;
    if (row.package && productId) {
      const outcome = await this.packages.importBalance(client, actor, {
        memberId: member.id,
        buyerUserId: account.userId,
        productId,
        sessions: row.package.sessions,
        expiresAt: new Date(`${row.package.expiresOn}T23:59:59+08:00`),
        importKey: sha256Hex(
          JSON.stringify([account.userId, row.who, row.name.toLowerCase(), row.birthDate, row.package.name, row.recordId]),
        ),
      });
      if (outcome === 'conflict') {
        throw new RowRejected('remaining_sessions', 'PACKAGE_ALREADY_IMPORTED', '这条课包已导入过且数值不同，请用人工调整');
      }
      // The record is already credited, yet no current member matches it: renamed or removed since the last import.
      if (outcome === 'unchanged' && member.created) {
        throw new RowRejected('name', 'MEMBER_MISMATCH', '这条课包已导入过，但账户里的成员已改名或删除');
      }
      packageOutcome = outcome;
    }
    let cardOutcome: Outcome = null;
    if (row.cardFen) {
      const outcome = await this.cards.importOpening(client, actor, account.userId, row.cardFen);
      if (outcome === 'conflict') {
        throw new RowRejected('card_balance_yuan', 'CARD_ALREADY_IMPORTED', '该账户的期初余额已导入过且金额不同，请用人工调整');
      }
      cardOutcome = outcome;
    }
    return {
      row: row.row,
      account: account.created ? 'new' : 'existing',
      member: member.created ? 'new' : 'existing',
      package: packageOutcome,
      card: cardOutcome,
    };
  }

  /** Reuses the household member with the same type, name and birth date; a near match is refused, not duplicated. */
  private async ensureMember(client: PoolClient, userId: string, row: ImportRow): Promise<{ id: string; created: boolean }> {
    const existing = await client.query<{ id: string; who: string; display_name: string; dob: string }>(
      `SELECT m.id, m.who::text AS who, m.display_name, m.date_of_birth::text AS dob
       FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE (h.primary_guardian_account_id = $1 OR m.account_id = $1) AND m.status <> 'archived'`,
      [userId],
    );
    const sameType = existing.rows.filter((member) => member.who === row.who);
    const named = sameType.filter((member) => member.display_name.trim().toLowerCase() === row.name.toLowerCase());
    const match = named.find((member) => member.dob === row.birthDate);
    if (match) return { id: match.id, created: false };
    if (named.length > 0 || (row.who === 'self' && sameType.length > 0)) {
      throw new RowRejected('name', 'MEMBER_MISMATCH', '账户里已有成员，但姓名或出生日期不一致');
    }
    const households = await client.query<{ id: string }>(
      `SELECT id FROM core_profiles.households WHERE primary_guardian_account_id = $1 ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
      [userId],
    );
    let householdId = households.rows[0]?.id;
    if (!householdId) {
      householdId = randomUUID();
      await client.query(`INSERT INTO core_profiles.households (id, name, primary_guardian_account_id) VALUES ($1, $2, $3)`, [
        householdId,
        `${row.guardianName ?? row.name}的家庭`,
        userId,
      ]);
    }
    const id = randomUUID();
    // A child waits for the guardian's own consent in the app before anything can be booked for them.
    await client.query(
      `INSERT INTO core_profiles.members (id, household_id, account_id, who, display_name, sex, date_of_birth, status)
       VALUES ($1, $2, $3, $4, $5, 'unspecified', $6, $7)`,
      [id, householdId, row.who === 'self' ? userId : null, row.who, row.name, row.birthDate, row.who === 'self' ? 'active' : 'pending_consent'],
    );
    await this.events.publish(
      'profiles.member_created',
      { memberId: id, householdId, who: row.who, ownerUserId: userId, occurredAt: new Date().toISOString() },
      client,
    );
    return { id, created: true };
  }

  private async products(client: Pool | PoolClient, tenantId: string): Promise<{ id: string; name: string }[]> {
    const rows = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM mod_packages.package_product WHERE tenant_id = $1 AND status = 'active' ORDER BY name, id`,
      [tenantId],
    );
    return rows.rows;
  }
}

function rowError(row: number, error: unknown): RowError {
  if (error instanceof RowRejected) return { row, column: error.column, code: error.code, message: error.message };
  if (error instanceof ApiException) return { row, column: null, code: error.code, message: '这一行无法导入' };
  if (error instanceof Error && error.message === 'HOUSEHOLD_MEMBER_LIMIT') {
    return { row, column: null, code: 'HOUSEHOLD_MEMBER_LIMIT', message: '该账户的家庭成员已满' };
  }
  throw error;
}

function summaryOf(rows: readonly ImportRow[], results: readonly RowResult[]) {
  const byRow = new Map(rows.map((row) => [row.row, row]));
  const count = (test: (result: RowResult) => boolean) => results.filter(test).length;
  return {
    accountsCreated: count((r) => r.account === 'new'),
    membersCreated: count((r) => r.member === 'new'),
    packagesCreated: count((r) => r.package === 'created'),
    packagesUnchanged: count((r) => r.package === 'unchanged'),
    cardsCreated: count((r) => r.card === 'created'),
    cardsUnchanged: count((r) => r.card === 'unchanged'),
    sessionsAdded: results.reduce((sum, r) => sum + (r.package === 'created' ? (byRow.get(r.row)?.package?.sessions ?? 0) : 0), 0),
    cardFenAdded: results.reduce((sum, r) => sum + (r.card === 'created' ? (byRow.get(r.row)?.cardFen ?? 0) : 0), 0),
  };
}
