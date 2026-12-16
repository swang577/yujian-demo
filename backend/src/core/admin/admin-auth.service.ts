import { randomInt, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL, REDIS } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { signAccessToken, verifyAccessToken } from '../kernel/auth/jwt';
import { ApiException } from '../kernel/http/api.exception';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { hmacSha256Hex, safeEqualText } from '../kernel/security/hash';
import { FIELD_ENCRYPTION, SMS_SENDER } from '../../ports/tokens';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import type { SmsSender } from '../../ports/sms-sender';
import { normalizeAdminPhone } from './admin.phone';
import { generateTotpSecret, otpauthUri, totpMatches } from './totp';
import { packSecret, unpackSecret } from './secret-pack';

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_LIMIT = 5;
const OTP_WINDOW_MS = 15 * 60 * 1000;
const TOTP_LOCK_SECONDS = 60 * 60;
const TOTP_LOCK_LIMIT = 10;
const CHALLENGE_TTL_SECONDS = 10 * 60;
const MAX_OTP_ATTEMPTS = 5;

interface AdminRow {
  id: string;
  status: 'active' | 'disabled';
  totp_secret_ciphertext: Buffer | null;
  totp_enabled_at: Date | null;
}

@Injectable()
export class AdminAuthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async requestSms(phoneInput: string): Promise<{ ok: true }> {
    const phone = normalizeAdminPhone(phoneInput);
    const phoneHash = this.phoneHash(phone);
    await this.limits.hit(`admin:otp:${phoneHash}`, OTP_LIMIT, OTP_WINDOW_MS, 'RATE_LIMITED');
    const admin = await this.findByHash(phoneHash);
    if (!admin) throw new ApiException(404, 'ADMIN_NOT_FOUND');
    if (admin.status !== 'active') throw new ApiException(403, 'ACCOUNT_DISABLED');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.sms.sendCode({ phone, code });
    const codeHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, `${phoneHash}:${code}`);
    await this.pool.query(
      `INSERT INTO core_admin.sms_otp_challenges (id, phone_hash, code_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [randomUUID(), phoneHash, codeHash, new Date(Date.now() + OTP_TTL_MS)],
    );
    return { ok: true };
  }

  async verifySms(phoneInput: string, code: string): Promise<{ mfaRequired: true; challengeToken: string }> {
    const phone = normalizeAdminPhone(phoneInput);
    const phoneHash = this.phoneHash(phone);
    const admin = await this.findByHash(phoneHash);
    if (!admin) throw new ApiException(404, 'ADMIN_NOT_FOUND');
    if (admin.status !== 'active') throw new ApiException(403, 'ACCOUNT_DISABLED');
    const client = await this.pool.connect();
    let ok = false;
    try {
      await client.query('BEGIN');
      ok = await this.consumeOtp(client, phoneHash, code);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    if (!ok) throw new ApiException(401, 'INVALID_OTP');
    const challengeToken = signAccessToken(
      {
        sub: admin.id,
        sid: randomUUID(),
        roles: [],
        realm: 'admin',
        purpose: 'admin_sms_challenge',
      },
      this.env.JWT_ACCESS_SECRET,
      CHALLENGE_TTL_SECONDS,
    );
    return { mfaRequired: true, challengeToken };
  }

  async enrollTotp(challengeToken: string): Promise<{ secret: string; otpauthUri: string }> {
    const adminId = this.challengeAdminId(challengeToken);
    const admin = await this.requireActive(adminId);
    if (admin.totp_enabled_at) throw new ApiException(409, 'TOTP_ALREADY_ENROLLED');
    const secret = generateTotpSecret();
    const packed = packSecret(this.encryption.encrypt(secret, 'totp_secret'));
    await this.pool.query(
      `UPDATE core_admin.admin_user SET totp_secret_ciphertext = $2, updated_at = now() WHERE id = $1`,
      [adminId, packed],
    );
    return { secret, otpauthUri: otpauthUri(secret) };
  }

  async verifyTotp(challengeToken: string, totpCode: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const adminId = this.challengeAdminId(challengeToken);
    const admin = await this.requireActive(adminId);
    if (!admin.totp_secret_ciphertext) throw new ApiException(409, 'TOTP_NOT_ENROLLED');
    const lockKey = `admin:totp:fail:${adminId}`;
    const locked = Number(await this.redis.get(lockKey));
    if (locked >= TOTP_LOCK_LIMIT) throw new ApiException(429, 'RATE_LIMITED');
    const secret = this.encryption.decrypt(unpackSecret(admin.totp_secret_ciphertext), 'totp_secret');
    if (!totpMatches(secret, totpCode.trim())) {
      const hits = await this.redis.incr(lockKey);
      const ttl = await this.redis.ttl(lockKey);
      if (ttl < 0) await this.redis.expire(lockKey, TOTP_LOCK_SECONDS);
      if (hits >= TOTP_LOCK_LIMIT) throw new ApiException(429, 'RATE_LIMITED');
      throw new ApiException(401, 'INVALID_TOTP');
    }
    await this.redis.del(lockKey);
    return this.openSession(adminId);
  }

  async bootstrap(phoneInput: string): Promise<{ adminId: string }> {
    const phone = normalizeAdminPhone(phoneInput);
    const phoneHash = this.phoneHash(phone);
    const encrypted = this.encryption.encrypt(phone, 'phone');
    const adminId = randomUUID();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('admin.bootstrap_super_admin'))`);
      const existing = await client.query(`SELECT 1 FROM core_admin.admin_role_assignment WHERE role = 'super_admin' LIMIT 1`);
      if ((existing.rowCount ?? 0) > 0) throw new ApiException(409, 'SUPER_ADMIN_EXISTS');
      await client.query(
        `INSERT INTO core_admin.admin_user
          (id, phone_ciphertext, phone_key_id, phone_iv, phone_hash, display_name, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
        [adminId, encrypted.ciphertext, encrypted.keyId, encrypted.nonce, phoneHash, '超级管理员'],
      );
      await client.query(
        `INSERT INTO core_admin.admin_role_assignment (admin_user_id, role, granted_by_admin_id) VALUES ($1, 'super_admin', NULL)`,
        [adminId],
      );
      await this.audit.append({
        actorType: 'system',
        actorId: adminId,
        action: 'admin.bootstrap_super_admin',
        targetType: 'admin_user',
        targetId: adminId,
        metadata: {},
        client,
      });
      await client.query('COMMIT');
      return { adminId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async openSession(adminId: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const roles = await this.rolesOf(adminId);
    const sessionId = randomUUID();
    const refreshToken = randomBytes(32).toString('base64url');
    const refreshHash = hmacSha256Hex(this.env.JWT_REFRESH_SECRET, refreshToken);
    const mfa = new Date();
    await this.pool.query(
      `UPDATE core_admin.admin_user SET totp_enabled_at = COALESCE(totp_enabled_at, $2), updated_at = now() WHERE id = $1`,
      [adminId, mfa],
    );
    await this.pool.query(
      `INSERT INTO core_admin.admin_session (id, admin_user_id, refresh_token_hash, mfa_verified_at, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [sessionId, adminId, refreshHash, mfa, new Date(Date.now() + this.env.JWT_REFRESH_TTL_SECONDS * 1000)],
    );
    const accessToken = signAccessToken(
      {
        sub: adminId,
        sid: sessionId,
        roles,
        realm: 'admin',
        purpose: 'access',
        mfaAt: Math.floor(mfa.getTime() / 1000),
      },
      this.env.JWT_ACCESS_SECRET,
      this.env.JWT_ACCESS_TTL_SECONDS,
    );
    return { accessToken, refreshToken, expiresIn: this.env.JWT_ACCESS_TTL_SECONDS };
  }

  private challengeAdminId(token: string): string {
    let claims: ReturnType<typeof verifyAccessToken>;
    try {
      claims = verifyAccessToken(token, this.env.JWT_ACCESS_SECRET);
    } catch (error) {
      if (error instanceof ApiException) throw new ApiException(401, 'UNAUTHORIZED');
      throw error;
    }
    if (claims.purpose !== 'admin_sms_challenge' || claims.realm !== 'admin') throw new ApiException(401, 'UNAUTHORIZED');
    return claims.sub;
  }

  private async consumeOtp(client: PoolClient, phoneHash: string, code: string): Promise<boolean> {
    const rows = await client.query<{ id: string; code_hash: string; expires_at: Date; attempts: number }>(
      `SELECT id, code_hash, expires_at, attempts FROM core_admin.sms_otp_challenges
       WHERE phone_hash = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phoneHash],
    );
    const row = rows.rows[0];
    if (!row) return false;
    if (row.expires_at.getTime() <= Date.now() || row.attempts >= MAX_OTP_ATTEMPTS) return false;
    const expected = hmacSha256Hex(this.env.PHONE_HASH_SECRET, `${phoneHash}:${code}`);
    if (!safeEqualText(expected, row.code_hash.trim())) {
      await client.query(`UPDATE core_admin.sms_otp_challenges SET attempts = attempts + 1 WHERE id = $1`, [row.id]);
      return false;
    }
    await client.query(`UPDATE core_admin.sms_otp_challenges SET expires_at = now() WHERE id = $1`, [row.id]);
    return true;
  }

  private async findByHash(phoneHash: string): Promise<AdminRow | null> {
    const rows = await this.pool.query<AdminRow>(
      `SELECT id, status, totp_secret_ciphertext, totp_enabled_at FROM core_admin.admin_user WHERE phone_hash = $1`,
      [phoneHash],
    );
    return rows.rows[0] ?? null;
  }

  private async requireActive(adminId: string): Promise<AdminRow> {
    const rows = await this.pool.query<AdminRow>(
      `SELECT id, status, totp_secret_ciphertext, totp_enabled_at FROM core_admin.admin_user WHERE id = $1`,
      [adminId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'ADMIN_NOT_FOUND');
    if (row.status !== 'active') throw new ApiException(403, 'ACCOUNT_DISABLED');
    return row;
  }

  private async rolesOf(adminId: string): Promise<string[]> {
    const rows = await this.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM core_admin.admin_role_assignment WHERE admin_user_id = $1 ORDER BY role`,
      [adminId],
    );
    return rows.rows.map((row) => row.role);
  }

  private phoneHash(phone: string): string {
    return hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone);
  }
}
