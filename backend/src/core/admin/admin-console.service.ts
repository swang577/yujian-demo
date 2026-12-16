import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL, RESOLVED_MODULES } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import type { AuthenticatedUser } from '../kernel/auth/decorators';
import { EventBus } from '../kernel/events/event-bus';
import { ApiException } from '../kernel/http/api.exception';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { moduleDefinitions } from '../kernel/module-definitions';
import { resolveEnabledModules, type RegisteredModule } from '../kernel/registry';
import { hmacSha256Hex } from '../kernel/security/hash';
import { FIELD_ENCRYPTION } from '../../ports/tokens';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { maskMainlandPhone, normalizeAdminPhone } from './admin.phone';

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET_KEY = /totp|secret|password|otp|token|code/i;

@Injectable()
export class AdminConsoleService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(RESOLVED_MODULES) private readonly runningModules: readonly RegisteredModule[],
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
  ) {}

  onModuleInit(): void {
    this.events.subscribe({
      id: 'admin.onboarding-submitted',
      moduleId: 'admin',
      event: 'tenant.onboarding_submitted',
      handle: async (payload, _event, client) => {
        const body = payload as { tenantId?: string; submittedAt?: string };
        if (!body.tenantId || !body.submittedAt) return;
        await (client as PoolClient).query(
          `INSERT INTO core_admin.onboarding_review (id, tenant_id, status)
           SELECT $1, $2, 'pending'
           WHERE NOT EXISTS (
             SELECT 1 FROM core_admin.onboarding_review
             WHERE tenant_id = $2 AND (
               status = 'pending'
               OR (completed_at IS NOT NULL AND completed_at >= $3::timestamptz)
             )
           )`,
          [randomUUID(), body.tenantId, body.submittedAt],
        );
      },
    });
  }

  async listOnboarding(query: { status?: string; cursor?: string; limit?: string }): Promise<{
    items: Record<string, unknown>[];
    nextCursor: string | null;
  }> {
    const status = query.status?.trim() || 'submitted';
    if (!['draft', 'submitted', 'verified', 'suspended'].includes(status)) throw new ApiException(400, 'VALIDATION_FAILED');
    const limit = parseLimit(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<{
      id: string;
      display_name: string;
      status: string;
      submitted_at: Date | null;
      review_id: string | null;
      review_status: string | null;
    }>(
      `SELECT m.id, m.display_name, m.status::text AS status, m.submitted_at, r.id AS review_id, r.status::text AS review_status
       FROM core_tenancy.merchant m
       LEFT JOIN core_admin.onboarding_review r ON r.tenant_id = m.id AND r.status = 'pending'
       WHERE m.status = $1::core_tenancy.merchant_status
         AND ($2::timestamptz IS NULL OR (m.submitted_at, m.id) < ($2::timestamptz, $3::uuid))
       ORDER BY m.submitted_at DESC NULLS LAST, m.id DESC
       LIMIT $4`,
      [status, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    const next = rows.rows.length > limit && last?.submitted_at ? encodeCursor(last.submitted_at, last.id) : null;
    return {
      items: page.map((row) => ({
        tenantId: row.id,
        displayName: row.display_name,
        status: row.status,
        submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
        reviewId: row.review_id,
        reviewStatus: row.review_status,
      })),
      nextCursor: next,
    };
  }

  async getOnboarding(tenantId: string): Promise<Record<string, unknown>> {
    if (!UUID_RE.test(tenantId)) throw new ApiException(404, 'NOT_FOUND');
    const merchant = await this.pool.query<{
      id: string;
      display_name: string;
      status: string;
      submitted_at: Date | null;
      legal_entity_id: string;
    }>(
      `SELECT id, display_name, status::text AS status, submitted_at, legal_entity_id
       FROM core_tenancy.merchant WHERE id = $1`,
      [tenantId],
    );
    const row = merchant.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    const legal = await this.pool.query<{
      legal_name: string;
      uscc_present: boolean;
      business_license_asset_id: string | null;
      legal_representative_name: string | null;
      contact_phone_e164: string | null;
      bank_account_name: string | null;
      created_by_user_id: string;
    }>(
      `SELECT legal_name, (uscc_ciphertext IS NOT NULL) AS uscc_present, business_license_asset_id,
              legal_representative_name, contact_phone_e164, bank_account_name, created_by_user_id
       FROM core_tenancy.legal_entity WHERE id = $1`,
      [row.legal_entity_id],
    );
    const entity = legal.rows[0];
    const location = await this.pool.query<{
      id: string;
      name: string;
      address_line: string;
      city_code: string | null;
      district_code: string | null;
    }>(
      `SELECT id, name, address_line, city_code, district_code
       FROM core_tenancy.location WHERE tenant_id = $1 AND is_primary = true`,
      [tenantId],
    );
    const owner = await this.pool.query<{ user_id: string }>(
      `SELECT user_id FROM core_tenancy.staff_membership
       WHERE tenant_id = $1 AND role = 'owner' AND status = 'active'
       ORDER BY created_at LIMIT 1`,
      [tenantId],
    );
    const review = await this.pool.query<{ id: string; status: string; notes: string | null }>(
      `SELECT id, status::text AS status, notes FROM core_admin.onboarding_review
       WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [tenantId],
    );
    const place = location.rows[0];
    const current = review.rows[0];
    return {
      tenantId: row.id,
      displayName: row.display_name,
      status: row.status,
      submittedAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
      review: current ? { id: current.id, status: current.status, notes: current.notes } : null,
      legalEntity: {
        legalName: entity?.legal_name ?? null,
        usccPresent: entity?.uscc_present ?? false,
        businessLicenseAssetId: entity?.business_license_asset_id ?? null,
        legalRepresentativeName: entity?.legal_representative_name ?? null,
        contactPhone: entity?.contact_phone_e164 ? maskMainlandPhone(entity.contact_phone_e164) : null,
        bankAccountName: entity?.bank_account_name ?? null,
      },
      primaryLocation: place
        ? {
            id: place.id,
            name: place.name,
            addressLine: place.address_line,
            cityCode: place.city_code,
            districtCode: place.district_code,
          }
        : null,
      submitter: { userId: owner.rows[0]?.user_id ?? entity?.created_by_user_id ?? null },
    };
  }

  async decide(
    adminId: string,
    tenantId: string,
    decision: 'approve' | 'reject' | 'suspend',
    notes: string | undefined,
  ): Promise<{ tenantId: string; decision: string; reviewStatus: string }> {
    if (!UUID_RE.test(tenantId)) throw new ApiException(404, 'NOT_FOUND');
    const reason = notes?.trim() ?? '';
    if ((decision === 'reject' || decision === 'suspend') && reason.length === 0) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    const reviewStatus = decision === 'approve' ? 'approved' : decision === 'suspend' ? 'suspended' : 'rejected';
    const outcome = decision === 'approve' ? 'verified' : decision === 'suspend' ? 'suspended' : 'rejected';
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const merchant = await client.query<{ status: string }>(
        `SELECT status::text AS status FROM core_tenancy.merchant WHERE id = $1 FOR UPDATE`,
        [tenantId],
      );
      const row = merchant.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      if (row.status !== 'submitted') throw new ApiException(409, 'TENANT_NOT_SUBMITTED');
      const updated = await client.query<{ id: string }>(
        `UPDATE core_admin.onboarding_review
         SET status = $2::core_admin.review_status, reviewer_admin_id = $3, notes = $4, completed_at = now()
         WHERE tenant_id = $1 AND status = 'pending'
         RETURNING id`,
        [tenantId, reviewStatus, adminId, reason || null],
      );
      if ((updated.rowCount ?? 0) === 0) {
        await client.query(
          `INSERT INTO core_admin.onboarding_review
            (id, tenant_id, status, reviewer_admin_id, notes, completed_at)
           VALUES ($1, $2, $3::core_admin.review_status, $4, $5, now())`,
          [randomUUID(), tenantId, reviewStatus, adminId, reason || null],
        );
      }
      const occurredAt = new Date().toISOString();
      const payload: { tenantId: string; outcome: string; adminUserId: string; occurredAt: string; reason?: string } = {
        tenantId,
        outcome,
        adminUserId: adminId,
        occurredAt,
      };
      if (reason) payload.reason = reason;
      await this.events.publish('admin.tenant_verification_completed', payload, client);
      await this.audit.append({
        actorType: 'admin',
        actorId: adminId,
        action: 'admin.tenant_verification_completed',
        targetType: 'merchant',
        targetId: tenantId,
        metadata: { decision, outcome },
        client,
      });
      await client.query('COMMIT');
      return { tenantId, decision, reviewStatus };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async searchUsers(
    admin: AuthenticatedUser,
    query: { phone?: string; userId?: string; cursor?: string; limit?: string },
  ): Promise<{ users: Record<string, unknown>[]; nextCursor: string | null }> {
    await this.limits.hit(`admin:search:${admin.id}`, 60, 60_000, 'RATE_LIMITED');
    const limit = parseLimit(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const userId = query.userId?.trim() || null;
    if (userId && !UUID_RE.test(userId)) throw new ApiException(400, 'VALIDATION_FAILED');
    const phoneHash = query.phone?.trim() ? hmacSha256Hex(this.env.PHONE_HASH_SECRET, normalizeAdminPhone(query.phone)) : null;
    const rows = await this.pool.query<{
      id: string;
      display_name: string | null;
      created_at: Date;
      phone_ciphertext: Buffer | null;
      phone_key_id: string | null;
      phone_iv: Buffer | null;
    }>(
      `SELECT id, display_name, created_at, phone_ciphertext, phone_key_id, phone_iv
       FROM core_identity.users
       WHERE anonymized_at IS NULL
         AND ($1::char(64) IS NULL OR phone_hash = $1)
         AND ($2::uuid IS NULL OR id = $2)
         AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT $5`,
      [phoneHash, userId, cursor?.at ?? null, cursor?.id ?? null, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    return {
      users: page.map((row) => ({
        id: row.id,
        displayName: row.display_name,
        phoneMasked: this.maskedPhone(row),
        createdAt: new Date(row.created_at).toISOString(),
      })),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  async revealPhone(admin: AuthenticatedUser, userId: string, justification: string): Promise<{ phone: string }> {
    if (!UUID_RE.test(userId)) throw new ApiException(404, 'NOT_FOUND');
    const reason = justification.trim();
    if (reason.length < 10) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.limits.hit(`admin:reveal:${admin.id}`, 20, DAY_MS, 'RATE_LIMITED');
    const rows = await this.pool.query<{
      phone_ciphertext: Buffer | null;
      phone_key_id: string | null;
      phone_iv: Buffer | null;
    }>(
      `SELECT phone_ciphertext, phone_key_id, phone_iv FROM core_identity.users WHERE id = $1 AND anonymized_at IS NULL`,
      [userId],
    );
    const row = rows.rows[0];
    if (!row?.phone_ciphertext || !row.phone_key_id || !row.phone_iv) throw new ApiException(404, 'USER_NOT_FOUND');
    const phone = this.encryption.decrypt(
      { ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv },
      'phone',
    );
    const occurredAt = new Date().toISOString();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO core_admin.pii_reveal_log (id, admin_user_id, target_type, target_id, field, justification)
         VALUES ($1, $2, 'user', $3, 'phone', $4)`,
        [randomUUID(), admin.id, userId, reason],
      );
      await this.audit.append({
        actorType: 'admin',
        actorId: admin.id,
        action: 'admin.pii_revealed',
        targetType: 'user',
        targetId: userId,
        metadata: { field: 'phone', justification: reason },
        client,
      });
      await this.events.publish(
        'admin.pii_revealed',
        { adminUserId: admin.id, targetType: 'user', targetId: userId, field: 'phone', occurredAt },
        client,
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { phone };
  }

  async searchAudit(
    admin: AuthenticatedUser,
    query: { from?: string; to?: string; actor?: string; action?: string; tenant?: string; cursor?: string; limit?: string },
  ): Promise<{ entries: Record<string, unknown>[]; nextCursor: string | null }> {
    const limit = parseLimit(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    const from = parseTime(query.from);
    const to = parseTime(query.to);
    const subset = isModeratorSubset(admin.roles);
    const rows = await this.pool.query<{
      id: string;
      actor_type: string;
      actor_id: string;
      action: string;
      target_type: string;
      target_id: string;
      created_at: Date;
      metadata: Record<string, unknown>;
    }>(
      `SELECT id::text AS id, actor_type, actor_id, action, target_type, target_id, created_at, metadata
       FROM kernel.audit_log
       WHERE ($1::timestamptz IS NULL OR created_at >= $1)
         AND ($2::timestamptz IS NULL OR created_at <= $2)
         AND ($3::text IS NULL OR actor_id = $3)
         AND ($4::text IS NULL OR action = $4)
         AND ($5::text IS NULL OR target_id = $5 OR metadata->>'tenantId' = $5)
         AND ($6::timestamptz IS NULL OR (created_at, id) < ($6::timestamptz, $7::bigint))
         AND ($8::boolean = false OR (
           action <> 'admin.pii_revealed'
           AND action <> 'media.id_document_accessed'
           AND action <> 'kernel.feature_flag_changed'
           AND action <> 'admin.feature_flag_changed'
           AND action NOT ILIKE '%refund%'
           AND NOT (
             metadata ? 'justification'
             AND (
               action ILIKE '%reveal%'
               OR action ILIKE '%id_document%'
               OR action ILIKE '%document_access%'
             )
           )
         ))
       ORDER BY created_at DESC, id DESC
       LIMIT $9`,
      [from, to, query.actor?.trim() || null, query.action?.trim() || null, query.tenant?.trim() || null, cursor?.at ?? null, cursor?.id ?? null, subset, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page.at(-1);
    return {
      entries: page.map((row) => ({
        id: row.id,
        actorType: row.actor_type,
        actorId: row.actor_id,
        action: row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        createdAt: new Date(row.created_at).toISOString(),
        metadata: sanitizeMetadata(row.metadata),
      })),
      nextCursor: rows.rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  modules(): {
    requiresRestart: boolean;
    featureFlagsHotReloadSeconds: number;
    running: string[];
    configured: string[];
    modules: { id: string; version: string; kind: string; running: boolean; configured: boolean }[];
  } {
    const running = [...this.runningModules.map((mod) => mod.manifest.id)].sort();
    const configuredRaw = process.env.ENABLED_MODULES ?? this.env.ENABLED_MODULES;
    let configured: string[] = [];
    let requiresRestart = false;
    try {
      configured = resolveEnabledModules({
        modules: moduleDefinitions,
        enabledModules: configuredRaw,
        appEnv: this.env.APP_ENV,
      })
        .map((mod) => mod.manifest.id)
        .sort();
      requiresRestart = configured.join('\n') !== running.join('\n');
    } catch {
      requiresRestart = true;
    }
    const runningSet = new Set(running);
    const configuredSet = new Set(configured);
    return {
      requiresRestart,
      featureFlagsHotReloadSeconds: 30,
      running,
      configured,
      modules: moduleDefinitions.map((mod) => ({
        id: mod.manifest.id,
        version: mod.manifest.version,
        kind: mod.kind,
        running: runningSet.has(mod.manifest.id),
        configured: configuredSet.has(mod.manifest.id),
      })),
    };
  }

  private maskedPhone(row: { phone_ciphertext: Buffer | null; phone_key_id: string | null; phone_iv: Buffer | null }): string | null {
    if (!row.phone_ciphertext || !row.phone_key_id || !row.phone_iv) return null;
    const phone = this.encryption.decrypt(
      { ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv },
      'phone',
    );
    return maskMainlandPhone(phone);
  }
}

function isModeratorSubset(roles: readonly string[]): boolean {
  const elevated = roles.includes('super_admin') || roles.includes('ops') || roles.includes('support');
  return roles.includes('moderator') && !elevated;
}

function parseLimit(raw: string | undefined): number {
  if (!raw) return 50;
  if (!/^\d+$/.test(raw)) throw new ApiException(400, 'VALIDATION_FAILED');
  const value = Number(raw);
  if (value < 1 || value > 100) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}

function parseTime(raw: string | undefined): string | null {
  if (!raw) return null;
  const time = Date.parse(raw);
  if (Number.isNaN(time)) throw new ApiException(400, 'VALIDATION_FAILED');
  return new Date(time).toISOString();
}

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${new Date(at).toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { at: string; id: string } | null {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    const split = text.lastIndexOf('|');
    if (split <= 0) return null;
    const at = text.slice(0, split);
    const id = text.slice(split + 1);
    if (Number.isNaN(Date.parse(at)) || id.length === 0) return null;
    return { at, id };
  } catch {
    return null;
  }
}

function sanitizeMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitizeMetadata(item));
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && /^\+861\d{10}$/.test(value)) return '[Redacted]';
    return value;
  }
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) continue;
    output[key] = sanitizeMetadata(item);
  }
  return output;
}
