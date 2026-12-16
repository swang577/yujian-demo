/**
 * A partner code is a secret. The browser sends it in a POST body so it never appears in a URL of this
 * site (access logs, history); only the server-to-server call carries it in the path.
 */
export const INVITE_CODE_RE = /^[A-Za-z0-9_-]{22}$/;

export function rewriteInvite(path: string, body: string | undefined): { path: string; method: string; body: string | undefined } | 'invalid' | null {
  if (path !== 'events/invite-preview' && path !== 'events/invite-accept') return null;
  const parsed = (body ? JSON.parse(body) : null) as { code?: unknown; memberId?: unknown } | null;
  const code = parsed?.code;
  if (typeof code !== 'string' || !INVITE_CODE_RE.test(code)) return 'invalid';
  if (path === 'events/invite-preview') return { path: `events/invites/${code}`, method: 'GET', body: undefined };
  return { path: `events/invites/${code}/accept`, method: 'POST', body: JSON.stringify({ memberId: parsed?.memberId }) };
}
