export function packUscc(blob: { nonce: Buffer; ciphertext: Buffer }): Buffer {
  return Buffer.concat([blob.nonce, blob.ciphertext]);
}

export function unpackUscc(packed: Buffer, keyId: string): { nonce: Buffer; ciphertext: Buffer; keyId: string } {
  if (packed.length < 29) throw new Error('ciphertext too short');
  return { nonce: packed.subarray(0, 12), ciphertext: packed.subarray(12), keyId };
}
