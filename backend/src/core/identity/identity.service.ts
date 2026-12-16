import { randomInt, randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL, REDIS } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { signAccessToken, verifyAccessToken } from '../kernel/auth/jwt';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ExtensionRegistry } from '../kernel/extension-points';
import { ApiException } from '../kernel/http/api.exception';
import { hmacSha256Hex, safeEqualText, shanghaiDay, shanghaiHour, sha256Hex } from '../kernel/security/hash';
import { SMS_SENDER, FIELD_ENCRYPTION } from '../../ports/tokens';
import type { SmsSender } from '../../ports/sms-sender';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import { DeletionBridge } from '../consent/deletion-bridge';
import { maskPhone, assertMainlandPhone } from './phone';
import { userAgentFamily } from './user-agent';

const OTP_TTL_MS = 5 * 60 * 1000;
const COOLDOWN_SECONDS = 60;
const DAILY_LIMIT = 10;
const HOURLY_IP_LIMIT = 20;
const MAX_ATTEMPTS = 5;
const ROLES = ['athlete', 'guardian', 'coach', 'merchant_staff', 'platform_admin', 'ops'] as const;
export type PlatformRole = (typeof ROLES)[number];
export type DevicePlatform = 'ios' | 'android' | 'web_merchant' | 'web_admin';

interface OtpFailure {
  ok: false;
  status: number;
  code: string;
}

interface TokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; roles: string[]; realNameStatus: string; deletionScheduledAt: string | null };
}

@Injectable()
export class IdentityService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(DeletionBridge) private readonly deletion: DeletionBridge,
  ) {}

  onModuleInit(): void {
    this.deletion.register((userId) => this.scheduleDeletion(userId));
    this.deletion.registerExisting((userId) => this.currentDeletionSchedule(userId));
    this.extensions.registerDataExport({
      moduleId: 'identity',
      exportForUser: (userId) => this.exportUser(userId),
    });
    this.events.subscribe({
      id: 'identity.member-created',
      moduleId: 'identity',
      event: 'profiles.member_created',
      handle: async (payload, _event, client) => {
        const body = payload as { who?: string; ownerUserId?: string };
        if (body.who !== 'child' || !body.ownerUserId) return;
        await this.grantRole(client as unknown as PoolClient, body.ownerUserId, 'guardian', 'system');
      },
    });
    this.events.subscribe({
      id: 'identity.staff-invite',
      moduleId: 'identity',
      event: 'tenancy.staff_invite_accepted',
      handle: async (payload, _event, client) => {
        const body = payload as { userId?: string; tenantRole?: string };
        if (body.tenantRole !== 'coach' || !body.userId) return;
        await this.grantRole(client as unknown as PoolClient, body.userId, 'coach', 'system');
      },
    });
  }

  /**
   * The account for a phone that staff vouch for (imports, admin-entered staff), created without a login.
   * The phone is stored as SMS sign-in stores it; verification still happens when its owner signs in.
   */
  async ensureUserByPhone(client: PoolClient, phoneInput: string, displayName?: string): Promise<{ userId: string; created: boolean }> {
    const phone = assertMainlandPhone(phoneInput);
    const phoneHash = this.phoneHash(phone);
    const encrypted = this.encryption.encrypt(phone, 'phone');
    const id = randomUUID();
    const inserted = await client.query(
      `INSERT INTO core_identity.users (id, phone_ciphertext, phone_key_id, phone_iv, phone_hash, display_name)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (phone_hash) DO NOTHING`,
      [id, encrypted.ciphertext, encrypted.keyId, encrypted.nonce, phoneHash, displayName ?? null],
    );
    if ((inserted.rowCount ?? 0) > 0) {
      await client.query(`INSERT INTO core_identity.user_roles (user_id, role) VALUES ($1, 'athlete')`, [id]);
      await this.events.publish('identity.user_created', { userId: id, occurredAt: new Date().toISOString() }, client);
      return { userId: id, created: true };
    }
    const found = await client.query<{ id: string; deletion_scheduled_at: Date | null; anonymized_at: Date | null }>(
      `SELECT id, deletion_scheduled_at, anonymized_at FROM core_identity.users WHERE phone_hash = $1 FOR UPDATE`,
      [phoneHash],
    );
    const user = found.rows[0];
    if (!user || user.anonymized_at || user.deletion_scheduled_at) throw new ApiException(409, 'ACCOUNT_PENDING_DELETION');
    if (displayName) {
      await client.query(`UPDATE core_identity.users SET display_name = $2, updated_at = now() WHERE id = $1 AND display_name IS NULL AND phone_verified_at IS NULL`, [
        user.id,
        displayName,
      ]);
    }
    return { userId: user.id, created: false };
  }

  async requestCode(phoneInput: string, ip: string): Promise<{ ok: true; retryAfter: null }> {
    const phone = assertMainlandPhone(phoneInput);
    const phoneHash = this.phoneHash(phone);
    const dayKey = this.dayKey(phoneHash);
    const hourKey = this.ipKey(ip);
    const daily = await this.bump(dayKey, 48 * 60 * 60);
    if (daily > DAILY_LIMIT) throw new ApiException(400, 'OTP_PHONE_DAILY_LIMIT');
    const hourly = await this.bump(hourKey, 2 * 60 * 60);
    if (hourly > HOURLY_IP_LIMIT) {
      await this.releaseSlot(dayKey);
      throw new ApiException(400, 'OTP_IP_HOURLY_LIMIT');
    }
    const locked = await this.redis.set(this.coolKey(phoneHash), '1', 'EX', COOLDOWN_SECONDS, 'NX');
    if (locked !== 'OK') {
      await this.releaseSlot(dayKey);
      await this.releaseSlot(hourKey);
      throw new ApiException(400, 'OTP_RESEND_COOLDOWN');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      await this.sms.sendCode({ phone, code });
    } catch (error) {
      await this.redis.del(this.coolKey(phoneHash));
      await this.releaseSlot(dayKey);
      await this.releaseSlot(hourKey);
      throw error;
    }
    const codeHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, `${phoneHash}:${code}`);
    const expires = new Date(Date.now() + OTP_TTL_MS);
    await this.pool.query(
      `INSERT INTO core_identity.sms_otp_challenges (id, phone_hash, code_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [randomUUID(), phoneHash, codeHash, expires],
    );
    await this.redis.set(this.hashKey(phoneHash), codeHash, 'EX', 300);
    return { ok: true, retryAfter: null };
  }

  async verifyCode(input: { phone: string; code: string; platform: DevicePlatform; userAgent?: string; ip: string }): Promise<TokenBundle> {
    const phone = assertMainlandPhone(input.phone);
    const phoneHash = this.phoneHash(phone);
    const client = await this.pool.connect();
    let failure: OtpFailure | undefined;
    let bundle: TokenBundle | undefined;
    try {
      await client.query('BEGIN');
      const otp = await this.checkOtp(client, phoneHash, input.code);
      if (!otp.ok) {
        const occurredAt = new Date().toISOString();
        await this.events.publish('identity.login_failed', { phoneHash, reason: otp.code.toLowerCase(), occurredAt }, client);
        await this.audit.append({
          actorType: 'anonymous',
          actorId: phoneHash,
          action: 'identity.login_failed',
          targetType: 'phone',
          targetId: phoneHash,
          metadata: { reason: otp.code.toLowerCase() },
          client,
        });
        await client.query('COMMIT');
        failure = otp;
      } else {
        bundle = await this.issueSession(client, { phone, phoneHash, platform: input.platform, userAgent: input.userAgent, ip: input.ip });
        await client.query('COMMIT');
        await this.extensions.notifyPhoneVerified(bundle.user.id, phoneHash);
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    if (failure) throw new ApiException(failure.status, failure.code);
    if (!bundle) throw new ApiException(500, 'INTERNAL_ERROR');
    return bundle;
  }

  async refresh(refreshToken: string): Promise<TokenBundle> {
    const hash = this.refreshHash(refreshToken);
    const client = await this.pool.connect();
    let failure: OtpFailure | undefined;
    let bundle: TokenBundle | undefined;
    try {
      await client.query('BEGIN');
      const found = await client.query<{
        id: string;
        user_id: string;
        family_id: string;
        expires_at: Date;
        revoked_at: Date | null;
        replaced_by: string | null;
        device_session_id: string;
      }>(
        `SELECT id, user_id, family_id, expires_at, revoked_at, replaced_by, device_session_id
         FROM core_identity.refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
        [hash],
      );
      const row = found.rows[0];
      if (!row) {
        await client.query('COMMIT');
        failure = { ok: false, status: 401, code: 'UNAUTHORIZED' };
      } else if (row.revoked_at || row.replaced_by) {
        await client.query(
          `UPDATE core_identity.refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1`,
          [row.family_id],
        );
        await this.audit.append({
          actorType: 'user',
          actorId: row.user_id,
          action: 'identity.refresh_reuse',
          targetType: 'refresh_family',
          targetId: row.family_id,
          metadata: {},
          client,
        });
        await client.query('COMMIT');
        failure = { ok: false, status: 401, code: 'REFRESH_REUSE_DETECTED' };
      } else if (row.expires_at.getTime() <= Date.now()) {
        await client.query('COMMIT');
        failure = { ok: false, status: 401, code: 'UNAUTHORIZED' };
      } else {
        const user = await this.loadUser(client, row.user_id);
        if (!user || user.anonymized_at) {
          await client.query('COMMIT');
          failure = { ok: false, status: 401, code: 'UNAUTHORIZED' };
        } else if (user.deletion_scheduled_at && user.deletion_scheduled_at.getTime() <= Date.now()) {
          await client.query('COMMIT');
          failure = { ok: false, status: 403, code: 'ACCOUNT_PENDING_DELETION' };
        } else {
          const roles = await this.rolesOf(client, row.user_id);
          const next = await this.rotateRefresh(client, row, roles);
          await client.query('UPDATE core_identity.device_sessions SET last_seen_at = now() WHERE id = $1', [row.device_session_id]);
          await client.query('COMMIT');
          bundle = next;
        }
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    if (failure) throw new ApiException(failure.status, failure.code);
    if (!bundle) throw new ApiException(500, 'INTERNAL_ERROR');
    return bundle;
  }

  async logout(accessToken: string | undefined, refreshToken: string | undefined): Promise<void> {
    if (accessToken) {
      try {
        const claims = verifyAccessToken(accessToken, this.env.JWT_ACCESS_SECRET);
        if (claims.realm === 'admin' || claims.purpose === 'admin_sms_challenge') {
          throw new ApiException(403, 'WRONG_AUTH_REALM');
        }
        await this.revokeSession(claims.sub, claims.sid);
      } catch (error) {
        if (error instanceof ApiException && error.code === 'WRONG_AUTH_REALM') throw error;
        // A logout with a stale access token still revokes a presented refresh token.
      }
    }
    if (!refreshToken) return;
    const hash = this.refreshHash(refreshToken);
    const found = await this.pool.query<{ user_id: string; device_session_id: string; revoked_at: Date | null }>(
      'SELECT user_id, device_session_id, revoked_at FROM core_identity.refresh_tokens WHERE token_hash = $1',
      [hash],
    );
    const row = found.rows[0];
    if (!row || row.revoked_at) return;
    await this.revokeSession(row.user_id, row.device_session_id);
  }

  async listSessions(userId: string, currentSessionId: string): Promise<{
    sessions: { id: string; label: string; platform: string; lastSeenAt: string; current: boolean }[];
  }> {
    const rows = await this.pool.query<{ id: string; label: string; platform: string; last_seen_at: Date }>(
      `SELECT id, label, platform, last_seen_at FROM core_identity.device_sessions
       WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [userId],
    );
    return {
      sessions: rows.rows.map((row) => ({
        id: row.id,
        label: row.label,
        platform: row.platform,
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
        current: row.id === currentSessionId,
      })),
    };
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const owned = await client.query('SELECT id FROM core_identity.device_sessions WHERE id = $1 AND user_id = $2', [sessionId, userId]);
      if (owned.rowCount === 0) throw new ApiException(404, 'NOT_FOUND');
      await client.query(
        `UPDATE core_identity.refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE device_session_id = $1`,
        [sessionId],
      );
      await client.query('UPDATE core_identity.device_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1', [sessionId]);
      const occurredAt = new Date().toISOString();
      await this.events.publish('identity.session_revoked', { userId, sessionId, occurredAt }, client);
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'identity.session_revoked',
        targetType: 'session',
        targetId: sessionId,
        metadata: {},
        client,
      });
    });
  }

  async me(userId: string): Promise<{
    id: string;
    roles: string[];
    realNameStatus: string;
    deletionScheduledAt: string | null;
    phoneMasked: string | null;
  }> {
    const user = await this.loadUser(this.pool, userId);
    if (!user || user.anonymized_at) throw new ApiException(401, 'UNAUTHORIZED');
    const roles = await this.rolesOf(this.pool, userId);
    return {
      id: user.id,
      roles,
      realNameStatus: user.real_name_status,
      deletionScheduledAt: user.deletion_scheduled_at ? new Date(user.deletion_scheduled_at).toISOString() : null,
      phoneMasked: user.phone_ciphertext && user.phone_key_id && user.phone_iv ? maskPhone(this.decryptPhone(user)) : null,
    };
  }

  async requestDeletion(userId: string, code: string): Promise<{ deletionScheduledAt: string }> {
    const user = await this.loadUser(this.pool, userId);
    if (!user || !user.phone_hash) throw new ApiException(401, 'UNAUTHORIZED');
    const client = await this.pool.connect();
    let failure: OtpFailure | undefined;
    let executeAt = '';
    try {
      await client.query('BEGIN');
      const otp = await this.checkOtp(client, user.phone_hash.trim(), code);
      if (!otp.ok) {
        await client.query('COMMIT');
        failure = otp;
      } else {
        executeAt = await this.scheduleInTransaction(client, userId);
        await client.query('COMMIT');
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    if (failure) throw new ApiException(failure.status, failure.code);
    return { deletionScheduledAt: executeAt };
  }

  async cancelDeletion(userId: string): Promise<{ cancelled: true }> {
    const updated = await this.pool.query(
      `UPDATE core_identity.users SET deletion_scheduled_at = NULL, updated_at = now()
       WHERE id = $1 AND anonymized_at IS NULL AND deletion_scheduled_at IS NOT NULL`,
      [userId],
    );
    if (updated.rowCount === 0) throw new ApiException(409, 'CONFLICT');
    await this.audit.append({
      actorType: 'user',
      actorId: userId,
      action: 'identity.account_deletion_cancelled',
      targetType: 'user',
      targetId: userId,
      metadata: {},
    });
    return { cancelled: true };
  }

  async assignRole(actorId: string, userId: string, role: PlatformRole): Promise<{ userId: string; roles: string[] }> {
    if (role === 'coach') throw new ApiException(403, 'ROLE_ASSIGNMENT_FORBIDDEN');
    return withTransaction(this.pool, async (client) => {
      const user = await this.loadUser(client, userId);
      if (!user || user.anonymized_at) throw new ApiException(404, 'NOT_FOUND');
      await this.grantRole(client, userId, role, actorId);
      const roles = await this.rolesOf(client, userId);
      return { userId, roles };
    });
  }

  async currentDeletionSchedule(userId: string): Promise<string | null> {
    const rows = await this.pool.query<{ deletion_scheduled_at: Date | null }>(
      'SELECT deletion_scheduled_at FROM core_identity.users WHERE id = $1',
      [userId],
    );
    const scheduled = rows.rows[0]?.deletion_scheduled_at;
    return scheduled ? new Date(scheduled).toISOString() : null;
  }

  async scheduleDeletion(userId: string): Promise<{ executeAt: string }> {
    const executeAt = await withTransaction(this.pool, (client) => this.scheduleInTransaction(client, userId));
    return { executeAt };
  }

  async runDeletionJob(now = new Date()): Promise<number> {
    const due = await this.pool.query<{ id: string }>(
      `SELECT id FROM core_identity.users
       WHERE deletion_scheduled_at IS NOT NULL AND deletion_scheduled_at <= $1 AND anonymized_at IS NULL`,
      [now],
    );
    let anonymized = 0;
    for (const row of due.rows) {
      const claimed = await withTransaction(this.pool, async (client) => {
        // Money a module still owes this person is recorded while the account can still be identified.
        const closing = await client.query<UserRow>(
          `SELECT * FROM core_identity.users
           WHERE id = $1 AND deletion_scheduled_at IS NOT NULL AND deletion_scheduled_at <= $2 AND anonymized_at IS NULL
           FOR UPDATE`,
          [row.id, now],
        );
        const user = closing.rows[0];
        if (!user) return false;
        const phoneMasked = user.phone_ciphertext && user.phone_key_id && user.phone_iv ? maskPhone(this.decryptPhone(user)) : null;
        for (const listener of this.extensions.accountClosureListeners()) {
          await listener.onAccountClosing(client, { userId: row.id, displayName: user.display_name, phoneMasked });
        }
        // Match schedule again inside the transaction so a concurrent cancel is a no-op.
        const updated = await client.query(
          `UPDATE core_identity.users SET
             phone_ciphertext = NULL, phone_key_id = NULL, phone_iv = NULL, phone_hash = NULL,
             display_name = NULL, anonymized_at = $2, deletion_scheduled_at = NULL, updated_at = $2
           WHERE id = $1 AND deletion_scheduled_at IS NOT NULL AND deletion_scheduled_at <= $2 AND anonymized_at IS NULL`,
          [row.id, now],
        );
        if ((updated.rowCount ?? 0) === 0) return false;
        await client.query(
          `UPDATE core_identity.refresh_tokens SET revoked_at = COALESCE(revoked_at, $2) WHERE user_id = $1`,
          [row.id, now],
        );
        await client.query(
          `UPDATE core_identity.device_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE user_id = $1`,
          [row.id, now],
        );
        const occurredAt = now.toISOString();
        await this.events.publish('identity.account_deleted', { userId: row.id, occurredAt }, client);
        await this.audit.append({
          actorType: 'system',
          actorId: 'identity.deletion_job',
          action: 'identity.account_deleted',
          targetType: 'user',
          targetId: row.id,
          metadata: {},
          client,
        });
        return true;
      });
      if (claimed) anonymized += 1;
    }
    return anonymized;
  }

  private async issueSession(
    client: PoolClient,
    input: { phone: string; phoneHash: string; platform: DevicePlatform; userAgent?: string; ip: string },
  ): Promise<TokenBundle> {
    const existing = await client.query<{ id: string; deletion_scheduled_at: Date | null; anonymized_at: Date | null }>(
      'SELECT id, deletion_scheduled_at, anonymized_at FROM core_identity.users WHERE phone_hash = $1 FOR UPDATE',
      [input.phoneHash],
    );
    let userId: string | undefined = existing.rows[0]?.id;
    let created = false;
    if (existing.rows[0]?.anonymized_at) userId = undefined;
    if (existing.rows[0]?.deletion_scheduled_at && existing.rows[0].deletion_scheduled_at.getTime() <= Date.now()) {
      throw new ApiException(403, 'ACCOUNT_PENDING_DELETION');
    }
    if (!userId) {
      userId = randomUUID();
      const encrypted = this.encryption.encrypt(input.phone, 'phone');
      await client.query(
        `INSERT INTO core_identity.users
          (id, phone_ciphertext, phone_key_id, phone_iv, phone_hash, phone_verified_at, real_name_status)
         VALUES ($1, $2, $3, $4, $5, now(), 'phone_verified')`,
        [userId, encrypted.ciphertext, encrypted.keyId, encrypted.nonce, input.phoneHash],
      );
      await client.query(
        `INSERT INTO core_identity.user_roles (user_id, role) VALUES ($1, 'athlete')`,
        [userId],
      );
      created = true;
    } else {
      const encrypted = this.encryption.encrypt(input.phone, 'phone');
      await client.query(
        `UPDATE core_identity.users SET
           phone_ciphertext = $2, phone_key_id = $3, phone_iv = $4, phone_verified_at = now(),
           real_name_status = 'phone_verified', updated_at = now()
         WHERE id = $1`,
        [userId, encrypted.ciphertext, encrypted.keyId, encrypted.nonce],
      );
    }
    const roles = await this.rolesOf(client, userId);
    const sessionId = randomUUID();
    const label = userAgentFamily(input.userAgent);
    const ipHash = sha256Hex(`${input.ip}|${this.env.IP_HASH_SALT}`);
    await client.query(
      `INSERT INTO core_identity.device_sessions (id, user_id, label, platform, ip_hash) VALUES ($1, $2, $3, $4, $5)`,
      [sessionId, userId, label, input.platform, ipHash],
    );
    const refreshToken = randomUUID() + randomUUID();
    const familyId = randomUUID();
    const refreshId = randomUUID();
    const expires = new Date(Date.now() + this.env.JWT_REFRESH_TTL_SECONDS * 1000);
    await client.query(
      `INSERT INTO core_identity.refresh_tokens (id, user_id, family_id, token_hash, expires_at, device_session_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [refreshId, userId, familyId, this.refreshHash(refreshToken), expires, sessionId],
    );
    const occurredAt = new Date().toISOString();
    if (created) await this.events.publish('identity.user_created', { userId, occurredAt }, client);
    await this.events.publish('identity.login_success', { userId, sessionId, platform: input.platform, occurredAt }, client);
    await this.audit.append({
      actorType: 'user',
      actorId: userId,
      action: 'identity.login_success',
      targetType: 'session',
      targetId: sessionId,
      metadata: { platform: input.platform },
      client,
    });
    const user = await this.loadUser(client, userId);
    return {
      accessToken: signAccessToken({ sub: userId, sid: sessionId, roles }, this.env.JWT_ACCESS_SECRET, this.env.JWT_ACCESS_TTL_SECONDS),
      refreshToken,
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
      user: {
        id: userId,
        roles,
        realNameStatus: user?.real_name_status ?? 'phone_verified',
        deletionScheduledAt: user?.deletion_scheduled_at ? new Date(user.deletion_scheduled_at).toISOString() : null,
      },
    };
  }

  private async rotateRefresh(
    client: PoolClient,
    row: { id: string; user_id: string; family_id: string; device_session_id: string },
    roles: string[],
  ): Promise<TokenBundle> {
    const refreshToken = randomUUID() + randomUUID();
    const refreshId = randomUUID();
    const expires = new Date(Date.now() + this.env.JWT_REFRESH_TTL_SECONDS * 1000);
    await client.query(
      `INSERT INTO core_identity.refresh_tokens (id, user_id, family_id, token_hash, expires_at, device_session_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [refreshId, row.user_id, row.family_id, this.refreshHash(refreshToken), expires, row.device_session_id],
    );
    await client.query(
      `UPDATE core_identity.refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1`,
      [row.id, refreshId],
    );
    const user = await this.loadUser(client, row.user_id);
    return {
      accessToken: signAccessToken(
        { sub: row.user_id, sid: row.device_session_id, roles },
        this.env.JWT_ACCESS_SECRET,
        this.env.JWT_ACCESS_TTL_SECONDS,
      ),
      refreshToken,
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
      user: {
        id: row.user_id,
        roles,
        realNameStatus: user?.real_name_status ?? 'phone_verified',
        deletionScheduledAt: user?.deletion_scheduled_at ? new Date(user.deletion_scheduled_at).toISOString() : null,
      },
    };
  }

  private async checkOtp(client: PoolClient, phoneHash: string, code: string): Promise<{ ok: true } | OtpFailure> {
    const rows = await client.query<{ id: string; code_hash: string; expires_at: Date; attempts: number }>(
      `SELECT id, code_hash, expires_at, attempts FROM core_identity.sms_otp_challenges
       WHERE phone_hash = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phoneHash],
    );
    const row = rows.rows[0];
    if (!row || row.expires_at.getTime() <= Date.now()) return { ok: false, status: 400, code: 'OTP_EXPIRED' };
    if (row.attempts >= MAX_ATTEMPTS) return { ok: false, status: 400, code: 'OTP_MAX_ATTEMPTS' };
    const expected = hmacSha256Hex(this.env.PHONE_HASH_SECRET, `${phoneHash}:${code}`);
    if (!safeEqualText(row.code_hash.trim(), expected)) {
      const updated = await client.query<{ attempts: number }>(
        'UPDATE core_identity.sms_otp_challenges SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts',
        [row.id],
      );
      const attempts = updated.rows[0]?.attempts ?? row.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) return { ok: false, status: 400, code: 'OTP_MAX_ATTEMPTS' };
      return { ok: false, status: 400, code: 'OTP_INVALID' };
    }
    await client.query('UPDATE core_identity.sms_otp_challenges SET expires_at = now() WHERE id = $1', [row.id]);
    return { ok: true };
  }

  private async scheduleInTransaction(client: PoolClient, userId: string): Promise<string> {
    const existing = await client.query<{ deletion_scheduled_at: Date | null }>(
      'SELECT deletion_scheduled_at FROM core_identity.users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    if (existing.rowCount === 0) throw new ApiException(404, 'NOT_FOUND');
    const current = existing.rows[0]?.deletion_scheduled_at;
    if (current) return new Date(current).toISOString();
    const executeAt = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
    await client.query('UPDATE core_identity.users SET deletion_scheduled_at = $2, updated_at = now() WHERE id = $1', [userId, executeAt]);
    const occurredAt = new Date().toISOString();
    await this.events.publish(
      'identity.account_deletion_scheduled',
      { userId, executeAt: executeAt.toISOString(), occurredAt },
      client,
    );
    await this.audit.append({
      actorType: 'user',
      actorId: userId,
      action: 'identity.account_deletion_scheduled',
      targetType: 'user',
      targetId: userId,
      metadata: { executeAt: executeAt.toISOString() },
      client,
    });
    return executeAt.toISOString();
  }

  private async grantRole(client: PoolClient, userId: string, role: PlatformRole, changedBy: string): Promise<boolean> {
    const inserted = await client.query(
      `INSERT INTO core_identity.user_roles (user_id, role, granted_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [userId, role, changedBy === 'system' ? null : changedBy],
    );
    if ((inserted.rowCount ?? 0) === 0) return false;
    const roles = await this.rolesOf(client, userId);
    const occurredAt = new Date().toISOString();
    await this.events.publish('identity.user_roles_changed', { userId, roles, changedBy, occurredAt }, client);
    await this.audit.append({
      actorType: changedBy === 'system' ? 'system' : 'user',
      actorId: changedBy,
      action: 'identity.user_roles_changed',
      targetType: 'user',
      targetId: userId,
      metadata: { role },
      client,
    });
    return true;
  }

  private async rolesOf(client: Pool | PoolClient, userId: string): Promise<string[]> {
    const rows = await client.query<{ role: string }>('SELECT role FROM core_identity.user_roles WHERE user_id = $1 ORDER BY role', [userId]);
    return rows.rows.map((row) => row.role);
  }

  private async loadUser(client: Pool | PoolClient, userId: string): Promise<UserRow | undefined> {
    const rows = await client.query<UserRow>(
      `SELECT id, phone_ciphertext, phone_key_id, phone_iv, phone_hash, real_name_status, display_name,
              anonymized_at, deletion_scheduled_at
       FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    return rows.rows[0];
  }

  private decryptPhone(user: UserRow): string {
    if (!user.phone_ciphertext || !user.phone_key_id || !user.phone_iv) return '';
    return this.encryption.decrypt(
      { ciphertext: user.phone_ciphertext, keyId: user.phone_key_id, nonce: user.phone_iv },
      'phone',
    );
  }

  private async exportUser(userId: string): Promise<Record<string, unknown>> {
    const user = await this.loadUser(this.pool, userId);
    if (!user) return { id: userId };
    const roles = await this.rolesOf(this.pool, userId);
    const sessions = await this.pool.query('SELECT id, label, platform, created_at FROM core_identity.device_sessions WHERE user_id = $1', [userId]);
    return {
      id: user.id,
      roles,
      realNameStatus: user.real_name_status,
      displayName: user.display_name,
      phone: user.phone_ciphertext ? this.decryptPhone(user) : null,
      anonymizedAt: user.anonymized_at ? new Date(user.anonymized_at).toISOString() : null,
      sessions: sessions.rows,
    };
  }

  private phoneHash(phone: string): string {
    return hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone);
  }

  private refreshHash(token: string): string {
    return hmacSha256Hex(this.env.JWT_REFRESH_SECRET, token);
  }

  private coolKey(phoneHash: string): string {
    return `otp:cool:${phoneHash}`;
  }

  private dayKey(phoneHash: string): string {
    return `otp:day:${phoneHash}:${shanghaiDay()}`;
  }

  private ipKey(ip: string): string {
    return `otp:ip:${sha256Hex(`${ip}|${this.env.IP_HASH_SALT}`)}:${shanghaiHour()}`;
  }

  private hashKey(phoneHash: string): string {
    return `otp:hash:${phoneHash}`;
  }

  private async bump(key: string, ttlSeconds: number): Promise<number> {
    const hits = await this.redis.incr(key);
    if (hits === 1) await this.redis.expire(key, ttlSeconds);
    return hits;
  }

  /** Rolls back a rate-limit counter when no OTP SMS is ultimately sent. */
  private async releaseSlot(key: string): Promise<void> {
    const left = await this.redis.decr(key);
    if (left <= 0) await this.redis.del(key);
  }
}

interface UserRow {
  id: string;
  phone_ciphertext: Buffer | null;
  phone_key_id: string | null;
  phone_iv: Buffer | null;
  phone_hash: string | null;
  real_name_status: string;
  display_name: string | null;
  anonymized_at: Date | null;
  deletion_scheduled_at: Date | null;
}

export const PLATFORM_ROLES = ROLES;
