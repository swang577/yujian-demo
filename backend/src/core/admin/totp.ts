import brand from '../brand.json';
import { createHmac, randomBytes } from 'node:crypto';
import { safeEqualText } from '../kernel/security/hash';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function otpauthUri(secret: string): string {
  const label = encodeURIComponent(`${brand.en}:staff`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(brand.en)}&algorithm=SHA1&digits=6&period=30`;
}

export function totpCode(secret: string, now = Date.now()): string {
  return hotp(base32Decode(secret), Math.floor(now / 1000 / 30));
}

export function totpMatches(secret: string, code: string, now = Date.now()): boolean {
  const candidate = /^\d{6}$/.test(code) ? code : '000000';
  const formatted = /^\d{6}$/.test(code);
  let matched = false;
  for (const offset of [-1, 0, 1]) {
    const expected = totpCode(secret, now + offset * 30_000);
    if (safeEqualText(expected, candidate) && formatted) matched = true;
  }
  return matched;
}

function hotp(key: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', key).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0xf;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    ((digest[offset + 1] ?? 0) << 16) |
    ((digest[offset + 2] ?? 0) << 8) |
    (digest[offset + 3] ?? 0);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(secret: string): Buffer {
  const cleaned = secret.replace(/=+$/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error('invalid totp secret');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
