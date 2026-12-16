export const ENCRYPTED_FIELDS = ['phone', 'id_number', 'dsr_export', 'totp_secret', 'invite_code', 'shipping_address'] as const;

export type EncryptedFieldName = (typeof ENCRYPTED_FIELDS)[number];

export interface EncryptedBlob {
  ciphertext: Buffer;
  keyId: string;
  nonce: Buffer;
}

export interface FieldEncryptionPort {
  encrypt(plaintext: string, field: EncryptedFieldName): EncryptedBlob;
  decrypt(blob: EncryptedBlob, field: EncryptedFieldName): string;
  activeKeyId(): string;
}
