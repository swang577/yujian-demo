const OCTET = /^(?:0|[1-9]\d{0,2})$/;

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!OCTET.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = ((value << 8) + octet) >>> 0;
  }
  return value;
}

export function isAllowlistEntry(entry: string): boolean {
  const [base, bits] = entry.split('/');
  if (!base || ipv4ToInt(base) === null) return false;
  if (bits === undefined) return true;
  if (!/^(?:0|[1-9]|[1-2]\d|3[0-2])$/.test(bits)) return false;
  return true;
}

export function ipMatchesAllowlist(ip: string, allowlist: readonly string[]): boolean {
  const candidate = ipv4ToInt(ip);
  if (candidate === null) return false;
  return allowlist.some((entry) => {
    const [base, bitsRaw] = entry.split('/');
    const network = ipv4ToInt(base ?? '');
    if (network === null) return false;
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    if (bits === 0) return true;
    const mask = bits === 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
    return (candidate & mask) === (network & mask);
  });
}

export function readClientIp(headerName: string, headerValue: string | undefined): string {
  const raw = headerValue?.trim() ?? '';
  if (!raw) return '';
  const parts = raw.split(',').map((part) => part.trim()).filter((part) => part.length > 0);
  if (parts.length === 0) return '';
  if (headerName.toLowerCase() === 'x-forwarded-for') return parts[parts.length - 1] ?? '';
  return parts[0] ?? '';
}
