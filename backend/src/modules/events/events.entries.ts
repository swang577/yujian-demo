import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ApiException } from '../../core/kernel/http/api.exception';
import { signupState, type EntryStatus, type MemberFacts, type Refusal, type SignupWindow } from './events.policy';
import { EVENT_COLUMNS, type DivisionRow, type EventRow } from './events.rows';
import { asPublic, asService } from './events.tx';

/** Writing signups: the pieces shared by self signup, invitations and club bulk. */

// Only columns granted to the clubs public role; rows the club has not published are filtered by its policies.
export const PUBLIC_HOST_JOIN = `JOIN mod_clubs.venue AS v ON v.id = e.venue_id AND v.status = 'published'
  JOIN mod_clubs.club_profile AS p ON p.tenant_id = v.tenant_id AND p.status = 'published'`;

export function refuse(refusal: Refusal | null): void {
  if (refusal) throw new ApiException(refusal.status, refusal.code, refusal.category);
}

export function assertSignupOpen(event: SignupWindow): void {
  const state = signupState(event, new Date());
  if (state !== 'open') throw new ApiException(409, state === 'not_open' ? 'SIGNUP_NOT_OPEN' : 'SIGNUP_CLOSED');
}

export async function isPubliclyListed(client: PoolClient, eventId: string): Promise<boolean> {
  await asPublic(client);
  const listed = await client.query(`SELECT 1 FROM mod_events.event AS e ${PUBLIC_HOST_JOIN} WHERE e.id = $1`, [eventId]);
  await asService(client);
  return listed.rows.length > 0;
}

/** The event a player wants to write to, read on the service connection before the tenant is known. */
export async function openTarget(client: PoolClient, eventId: string): Promise<EventRow> {
  const listed = await isPubliclyListed(client, eventId);
  const found = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1`, [eventId]);
  const target = found.rows[0];
  if (target && !target.hidden && target.status === 'cancelled') throw new ApiException(409, 'SIGNUP_CLOSED');
  if (!target || !listed) throw new ApiException(404, 'EVENT_NOT_FOUND');
  return target;
}

export async function assertNotSignedUp(client: PoolClient, divisionId: string, memberIds: readonly string[]): Promise<void> {
  const existing = await client.query(
    `SELECT 1 FROM mod_events.entry_player WHERE division_id = $1 AND member_id = ANY($2::uuid[]) AND active`,
    [divisionId, memberIds],
  );
  if (existing.rows.length > 0) throw new ApiException(409, 'ALREADY_SIGNED_UP');
}

/** The partial unique index is the last guard against a double signup. */
export async function oneLivePlace<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if ((error as { constraint?: string }).constraint === 'entry_player_live_member_uq') {
      throw new ApiException(409, 'ALREADY_SIGNED_UP');
    }
    throw error;
  }
}

/** The account that sees a player's row: their own, else the guardian's. */
export function playerAccount(member: MemberFacts): string {
  return member.accountId ?? member.guardianId;
}

export async function insertEntry(
  client: PoolClient,
  entry: {
    event: EventRow;
    division: DivisionRow;
    registrationId: string;
    status: EntryStatus;
    queueSeq: string | null;
    expiresAt: Date | null;
    players: { member: MemberFacts | null; consent: 'accepted' | 'pending'; inviteHash?: string }[];
  },
): Promise<string> {
  const id = randomUUID();
  const { event, division } = entry;
  await client.query(
    `INSERT INTO mod_events.entry (id, tenant_id, registration_id, event_id, division_id, status, fee_fen, queue_seq, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, event.tenant_id, entry.registrationId, event.id, division.id, entry.status, division.fee_fen, entry.queueSeq, entry.expiresAt],
  );
  for (const [index, player] of entry.players.entries()) {
    await client.query(
      `INSERT INTO mod_events.entry_player (id, tenant_id, entry_id, division_id, member_id, user_id, position, consent, invite_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        randomUUID(),
        event.tenant_id,
        id,
        division.id,
        player.member?.id ?? null,
        player.member ? playerAccount(player.member) : null,
        index + 1,
        player.consent,
        player.inviteHash ?? null,
      ],
    );
  }
  return id;
}
