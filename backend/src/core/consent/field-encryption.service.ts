import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import type { EncryptedBlob, EncryptedFieldName, FieldEncryptionPort } from '../../ports/field-encryption';
import { packSecret, unpackSecret } from '../admin/secret-pack';

@Injectable()
export class FieldEncryptionService implements FieldEncryptionPort, OnModuleInit {
  private readonly keys = new Map<string, Buffer>();
  private active: string;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) env: Env,
  ) {
    this.active = env.FIELD_ENCRYPTION_KEY_ID;
    this.keys.set(this.active, decodeKey(env.FIELD_ENCRYPTION_KEY, this.active));
    if (env.FIELD_ENCRYPTION_PREVIOUS_KEYS.trim()) {
      const parsed = JSON.parse(env.FIELD_ENCRYPTION_PREVIOUS_KEYS) as Record<string, string>;
      for (const [keyId, material] of Object.entries(parsed)) this.keys.set(keyId, decodeKey(material, keyId));
    }
  }

  async onModuleInit(): Promise<void> {
    await this.assertCiphertextReadable();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE core_consent.encryption_keys SET status = 'retired', retired_at = now() WHERE status = 'active' AND key_id <> $1`,
        [this.active],
      );
      await client.query(
        `INSERT INTO core_consent.encryption_keys (key_id, status) VALUES ($1, 'active')
         ON CONFLICT (key_id) DO UPDATE SET status = 'active', retired_at = NULL`,
        [this.active],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    await this.reencryptAll();
  }

  private async assertCiphertextReadable(): Promise<void> {
    const ids = new Set<string>();
    const fields = await this.pool.query<{ key_id: string }>('SELECT DISTINCT key_id FROM core_consent.encrypted_fields');
    const phones = await this.pool.query<{ phone_key_id: string }>(
      'SELECT DISTINCT phone_key_id FROM core_identity.users WHERE phone_key_id IS NOT NULL',
    );
    const artifacts = await this.pool.query<{ key_id: string }>('SELECT DISTINCT key_id FROM core_consent.dsr_artifacts');
    const adminPhones = await this.pool.query<{ phone_key_id: string }>(
      'SELECT DISTINCT phone_key_id FROM core_admin.admin_user WHERE phone_key_id IS NOT NULL',
    );
    const adminTotp = await this.pool.query<{ totp_secret_ciphertext: Buffer }>(
      'SELECT totp_secret_ciphertext FROM core_admin.admin_user WHERE totp_secret_ciphertext IS NOT NULL',
    );
    for (const row of fields.rows) ids.add(row.key_id);
    for (const row of phones.rows) ids.add(row.phone_key_id);
    for (const row of artifacts.rows) ids.add(row.key_id);
    for (const row of adminPhones.rows) ids.add(row.phone_key_id);
    for (const row of adminTotp.rows) ids.add(unpackSecret(row.totp_secret_ciphertext).keyId);
    const missing = [...ids].filter((keyId) => !this.keys.has(keyId));
    if (missing.length > 0) {
      throw new Error(
        `Cannot open ciphertext for encryption key_id ${missing.join(', ')}. Set FIELD_ENCRYPTION_PREVIOUS_KEYS before changing FIELD_ENCRYPTION_KEY_ID.`,
      );
    }
  }

  activeKeyId(): string {
    return this.active;
  }

  encrypt(plaintext: string, field: EncryptedFieldName): EncryptedBlob {
    return this.encryptBytes(Buffer.from(plaintext, 'utf8'), field);
  }

  decrypt(blob: EncryptedBlob, field: EncryptedFieldName): string {
    return this.decryptBytes(blob, field).toString('utf8');
  }

  encryptBytes(plaintext: Buffer, field: string): EncryptedBlob {
    const key = this.requireKey(this.active);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(field));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    return { ciphertext: encrypted, keyId: this.active, nonce };
  }

  decryptBytes(blob: EncryptedBlob, field: string): Buffer {
    const key = this.requireKey(blob.keyId);
    if (blob.ciphertext.length < 16) throw new Error('ciphertext too short');
    const tag = blob.ciphertext.subarray(blob.ciphertext.length - 16);
    const data = blob.ciphertext.subarray(0, blob.ciphertext.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', key, blob.nonce);
    decipher.setAAD(Buffer.from(field));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  }

  async rotateActiveKey(keyId: string, key: Buffer): Promise<void> {
    if (key.length !== 32) throw new Error('encryption key must be 32 bytes');
    this.keys.set(keyId, key);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE core_consent.encryption_keys SET status = 'retired', retired_at = now() WHERE status = 'active' AND key_id <> $1`,
        [keyId],
      );
      await client.query(
        `INSERT INTO core_consent.encryption_keys (key_id, status) VALUES ($1, 'active')
         ON CONFLICT (key_id) DO UPDATE SET status = 'active', retired_at = NULL`,
        [keyId],
      );
      await client.query('COMMIT');
      this.active = keyId;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async writeEncryptedField(input: {
    ownerType: string;
    ownerId: string;
    fieldName: string;
    plaintext: string;
    field: EncryptedFieldName;
  }): Promise<{ id: string }> {
    const blob = this.encrypt(input.plaintext, input.field);
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO core_consent.encrypted_fields (id, owner_type, owner_id, field_name, ciphertext, key_id, nonce)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, input.ownerType, input.ownerId, input.fieldName, blob.ciphertext, blob.keyId, blob.nonce],
    );
    return { id };
  }

  async readEncryptedField(id: string, field: EncryptedFieldName): Promise<string> {
    const rows = await this.pool.query<{ ciphertext: Buffer; key_id: string; nonce: Buffer }>(
      'SELECT ciphertext, key_id, nonce FROM core_consent.encrypted_fields WHERE id = $1',
      [id],
    );
    const row = rows.rows[0];
    if (!row) throw new Error('encrypted field not found');
    return this.decrypt({ ciphertext: row.ciphertext, keyId: row.key_id, nonce: row.nonce }, field);
  }

  async reencryptAll(): Promise<number> {
    let count = 0;
    const fields = await this.pool.query<{
      id: string;
      field_name: string;
      ciphertext: Buffer;
      key_id: string;
      nonce: Buffer;
    }>('SELECT id, field_name, ciphertext, key_id, nonce FROM core_consent.encrypted_fields WHERE key_id <> $1', [this.active]);
    for (const row of fields.rows) {
      const plain = this.decryptBytes({ ciphertext: row.ciphertext, keyId: row.key_id, nonce: row.nonce }, row.field_name);
      const next = this.encryptBytes(plain, row.field_name);
      await this.pool.query(
        'UPDATE core_consent.encrypted_fields SET ciphertext = $2, key_id = $3, nonce = $4 WHERE id = $1',
        [row.id, next.ciphertext, next.keyId, next.nonce],
      );
      count += 1;
    }
    const phones = await this.pool.query<{ id: string; phone_ciphertext: Buffer; phone_key_id: string; phone_iv: Buffer }>(
      `SELECT id, phone_ciphertext, phone_key_id, phone_iv FROM core_identity.users
       WHERE phone_key_id IS NOT NULL AND phone_key_id <> $1`,
      [this.active],
    );
    for (const row of phones.rows) {
      const plain = this.decrypt({ ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv }, 'phone');
      const next = this.encrypt(plain, 'phone');
      await this.pool.query(
        'UPDATE core_identity.users SET phone_ciphertext = $2, phone_key_id = $3, phone_iv = $4, updated_at = now() WHERE id = $1',
        [row.id, next.ciphertext, next.keyId, next.nonce],
      );
      count += 1;
    }
    const artifacts = await this.pool.query<{ request_id: string; ciphertext: Buffer; key_id: string; nonce: Buffer }>(
      'SELECT request_id, ciphertext, key_id, nonce FROM core_consent.dsr_artifacts WHERE key_id <> $1',
      [this.active],
    );
    for (const row of artifacts.rows) {
      const plain = this.decryptBytes({ ciphertext: row.ciphertext, keyId: row.key_id, nonce: row.nonce }, 'dsr_export');
      const next = this.encryptBytes(plain, 'dsr_export');
      await this.pool.query(
        'UPDATE core_consent.dsr_artifacts SET ciphertext = $2, key_id = $3, nonce = $4 WHERE request_id = $1',
        [row.request_id, next.ciphertext, next.keyId, next.nonce],
      );
      count += 1;
    }
    const adminPhones = await this.pool.query<{ id: string; phone_ciphertext: Buffer; phone_key_id: string; phone_iv: Buffer }>(
      `SELECT id, phone_ciphertext, phone_key_id, phone_iv FROM core_admin.admin_user
       WHERE phone_key_id IS NOT NULL AND phone_key_id <> $1`,
      [this.active],
    );
    for (const row of adminPhones.rows) {
      const plain = this.decrypt({ ciphertext: row.phone_ciphertext, keyId: row.phone_key_id, nonce: row.phone_iv }, 'phone');
      const next = this.encrypt(plain, 'phone');
      await this.pool.query(
        `UPDATE core_admin.admin_user
         SET phone_ciphertext = $2, phone_key_id = $3, phone_iv = $4, updated_at = now()
         WHERE id = $1`,
        [row.id, next.ciphertext, next.keyId, next.nonce],
      );
      count += 1;
    }
    const adminTotp = await this.pool.query<{ id: string; totp_secret_ciphertext: Buffer }>(
      'SELECT id, totp_secret_ciphertext FROM core_admin.admin_user WHERE totp_secret_ciphertext IS NOT NULL',
    );
    for (const row of adminTotp.rows) {
      const current = unpackSecret(row.totp_secret_ciphertext);
      if (current.keyId === this.active) continue;
      const plain = this.decrypt(current, 'totp_secret');
      const next = packSecret(this.encrypt(plain, 'totp_secret'));
      await this.pool.query(
        'UPDATE core_admin.admin_user SET totp_secret_ciphertext = $2, updated_at = now() WHERE id = $1',
        [row.id, next],
      );
      count += 1;
    }
    return count;
  }

  private requireKey(keyId: string): Buffer {
    const key = this.keys.get(keyId);
    if (!key) throw new Error(`unknown encryption key ${keyId}`);
    return key;
  }
}

function decodeKey(material: string, keyId: string): Buffer {
  const key = Buffer.from(material, 'base64');
  if (key.length !== 32) throw new Error(`encryption key ${keyId} must be 32 bytes`);
  return key;
}
