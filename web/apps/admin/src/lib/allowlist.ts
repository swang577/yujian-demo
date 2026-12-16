import { BlockList, isIP } from 'node:net';

export function ipDecision(headers: Headers): 'skip' | 'allow' | 'deny' {
  if (process.env.APP_ENV !== 'production') {
    return 'skip';
  }
  const raw = process.env.ADMIN_IP_ALLOWLIST?.trim() ?? '';
  if (!raw) {
    return 'skip';
  }
  const headerName = process.env.CLIENT_IP_HEADER?.trim() || 'x-real-ip';
  const rawValue = headers.get(headerName) ?? '';
  const hop = clientAddress(headerName, rawValue);
  return allows(raw, hop) ? 'allow' : 'deny';
}

export function clientAddress(headerName: string, value: string): string {
  if (headerName.toLowerCase() === 'x-forwarded-for') {
    const hops = value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return hops[hops.length - 1] ?? '';
  }
  return value.trim();
}

function allows(raw: string, ip: string): boolean {
  const version = isIP(ip);
  if (version === 0) {
    return false;
  }
  const list = new BlockList();
  for (const part of raw.split(',')) {
    const entry = part.trim();
    if (!entry) {
      continue;
    }
    const slash = entry.lastIndexOf('/');
    try {
      if (slash > 0) {
        const addr = entry.slice(0, slash);
        const prefix = Number(entry.slice(slash + 1));
        const addrVersion = isIP(addr);
        if (addrVersion === 0 || !Number.isInteger(prefix)) {
          return false;
        }
        list.addSubnet(addr, prefix, addrVersion === 6 ? 'ipv6' : 'ipv4');
      } else {
        const addrVersion = isIP(entry);
        if (addrVersion === 0) {
          return false;
        }
        list.addAddress(entry, addrVersion === 6 ? 'ipv6' : 'ipv4');
      }
    } catch {
      return false;
    }
  }
  return list.check(ip, version === 6 ? 'ipv6' : 'ipv4');
}
