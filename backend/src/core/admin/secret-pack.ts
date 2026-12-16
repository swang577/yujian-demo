import type { EncryptedBlob } from '../../ports/field-encryption';

export function packSecret(blob: EncryptedBlob): Buffer {
  const keyId = Buffer.from(blob.keyId, 'utf8');
  if (keyId.length > 255) throw new Error('encryption key id is too long');
  return Buffer.concat([Buffer.from([1, keyId.length]), keyId, blob.nonce, blob.ciphertext]);
}

export function unpackSecret(packed: Buffer): EncryptedBlob {
  if (packed.length < 16 || packed[0] !== 1) throw new Error('totp secret ciphertext is unreadable');
  const keyLength = packed[1] ?? 0;
  const keyStart = 2;
  const nonceStart = keyStart + keyLength;
  const cipherStart = nonceStart + 12;
  if (packed.length < cipherStart + 16) throw new Error('totp secret ciphertext is unreadable');
  return {
    keyId: packed.subarray(keyStart, nonceStart).toString('utf8'),
    nonce: packed.subarray(nonceStart, cipherStart),
    ciphertext: packed.subarray(cipherStart),
  };
}
