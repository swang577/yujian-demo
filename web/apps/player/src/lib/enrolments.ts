import 'server-only';
import { serverGet } from './server-fetch';
import type { ClassSession } from './svc-types';

/** Keeps one page from fanning out without bound. */
const PROBE_LIMIT = 48;

/**
 * There is no "my enrolments" endpoint. A session's check-in code is only issued for an enrolled
 * member (otherwise 409 NOT_ENROLLED), so asking for it answers the question. `enrolled` holds
 * `sessionId:memberId` pairs; `incomplete` says some pairs could not be checked.
 */
export async function loadEnrolled(sessions: readonly ClassSession[], memberIds: readonly string[]): Promise<{ enrolled: string[]; incomplete: boolean }> {
  const all = sessions
    .filter((s) => s.status === 'scheduled' && s.enrolledCount > 0)
    .flatMap((s) => memberIds.map((memberId) => ({ sessionId: s.id, memberId })));
  let incomplete = all.length > PROBE_LIMIT;
  const found = await Promise.all(
    all.slice(0, PROBE_LIMIT).map(async ({ sessionId, memberId }) => {
      const r = await serverGet<{ payload: string }>(`classes/sessions/${sessionId}/check-in-qr?memberId=${memberId}`);
      if (r.ok) return `${sessionId}:${memberId}`;
      if (r.error.code !== 'NOT_ENROLLED') incomplete = true;
      return null;
    }),
  );
  return { enrolled: found.filter((x): x is string => x !== null), incomplete };
}
