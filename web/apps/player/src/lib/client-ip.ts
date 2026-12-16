import { isIP } from 'node:net';

/**
 * The visitor's address, for the backend's per-IP limits (it reads the last `X-Forwarded-For` hop).
 * Only a header named by `CLIENT_IP_HEADER` is read, and only the deployment may set it: name a header
 * that the trusted edge in front of this server always overwrites (or appends to, for
 * `x-forwarded-for`). Unset means no edge, so nothing a browser sends is forwarded.
 */
export function clientIpHeaders(incoming: { get(name: string): string | null }): Record<string, string> {
  const name = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
  if (!name) return {};
  const parts = (incoming.get(name) ?? '').split(',').map((part) => part.trim());
  // Earlier x-forwarded-for hops come from the client; only the edge's own entry counts.
  const ip = name === 'x-forwarded-for' ? parts[parts.length - 1]! : parts.length === 1 ? parts[0]! : '';
  return isIP(ip) ? { 'x-forwarded-for': ip } : {};
}
