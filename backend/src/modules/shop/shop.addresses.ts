import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import type { AddressInput } from './shop.dto';

export type AddressBody = Omit<AddressInput, 'isDefault'>;

const FIELD = 'shipping_address';

/**
 * Writes one encrypted copy of an address. It goes in the trunk's encrypted field table, so key rotation re-wraps it.
 * Must run on the service role.
 */
export async function sealAddress(
  client: PoolClient,
  encryption: FieldEncryptionPort,
  owner: { type: 'shop_address' | 'shop_order'; id: string },
  address: AddressBody,
): Promise<string> {
  const id = randomUUID();
  const blob = encryption.encrypt(JSON.stringify(address), FIELD);
  await client.query(
    `INSERT INTO core_consent.encrypted_fields (id, owner_type, owner_id, field_name, ciphertext, key_id, nonce)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, owner.type, owner.id, FIELD, blob.ciphertext, blob.keyId, blob.nonce],
  );
  return id;
}

export async function openAddresses(
  db: Pool | PoolClient,
  encryption: FieldEncryptionPort,
  fieldIds: readonly string[],
): Promise<Map<string, AddressBody>> {
  if (fieldIds.length === 0) return new Map();
  const rows = await db.query<{ id: string; ciphertext: Buffer; key_id: string; nonce: Buffer }>(
    `SELECT id, ciphertext, key_id, nonce FROM core_consent.encrypted_fields WHERE id = ANY($1::uuid[])`,
    [fieldIds],
  );
  return new Map(
    rows.rows.map((row) => [
      row.id,
      JSON.parse(encryption.decrypt({ ciphertext: row.ciphertext, keyId: row.key_id, nonce: row.nonce }, FIELD)) as AddressBody,
    ]),
  );
}

export async function eraseFields(db: Pool | PoolClient, fieldIds: readonly string[]): Promise<void> {
  if (fieldIds.length === 0) return;
  await db.query(`DELETE FROM core_consent.encrypted_fields WHERE id = ANY($1::uuid[])`, [fieldIds]);
}
