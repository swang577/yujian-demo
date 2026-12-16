import { createHash, randomBytes } from 'node:crypto';
import type { FieldEncryptionPort } from '../../ports/field-encryption';

/** 128 random bits. Only the hash is stored with the entry. */
export function newInviteCode(): string {
  return randomBytes(16).toString('base64url');
}

export function inviteHash(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

export const INVITE_CODE_RE = /^[A-Za-z0-9_-]{22}$/;

/** A replayed signup must return the same code, so the stored response holds it encrypted, never in the clear. */
export interface SealedCode {
  ciphertext: string;
  keyId: string;
  nonce: string;
}

export function sealCode(encryption: FieldEncryptionPort, code: string): SealedCode {
  const blob = encryption.encrypt(code, 'invite_code');
  return { ciphertext: blob.ciphertext.toString('base64'), keyId: blob.keyId, nonce: blob.nonce.toString('base64') };
}

export function openCode(encryption: FieldEncryptionPort, sealed: SealedCode): string {
  return encryption.decrypt(
    { ciphertext: Buffer.from(sealed.ciphertext, 'base64'), keyId: sealed.keyId, nonce: Buffer.from(sealed.nonce, 'base64') },
    'invite_code',
  );
}
