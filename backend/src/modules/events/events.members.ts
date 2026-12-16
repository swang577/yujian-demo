import type { PoolClient } from 'pg';
import { ageYears } from '../../core/profiles/age';
import { ApiException } from '../../core/kernel/http/api.exception';
import { ADULT_AGE, actorRefusal, type MemberFacts } from './events.policy';

export async function loadMembers(client: PoolClient, memberIds: readonly string[]): Promise<Map<string, MemberFacts>> {
  const rows = await client.query<MemberFacts>(
    `SELECT m.id, m.display_name AS name, m.sex::text AS sex, to_char(m.date_of_birth, 'YYYY-MM-DD') AS "dateOfBirth",
            m.status::text AS status, m.account_id AS "accountId", h.primary_guardian_account_id AS "guardianId",
            EXISTS (SELECT 1 FROM core_consent.guardian_child_consents AS c WHERE c.child_member_id = m.id) AS consented
     FROM core_profiles.members AS m
     JOIN core_profiles.households AS h ON h.id = m.household_id
     WHERE m.id = ANY($1::uuid[])`,
    [memberIds],
  );
  return new Map(rows.rows.map((row) => [row.id, row]));
}

/** Ages of the profiles this account holds for itself. Empty when the account never said how old its owner is. */
export async function ownAges(client: PoolClient, userId: string): Promise<number[]> {
  const rows = await client.query<{ dob: string }>(
    `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM core_profiles.members WHERE account_id = $1`,
    [userId],
  );
  return rows.rows.map((row) => ageYears(row.dob));
}

/** A minor's account never writes signups, not even in a household it created itself. */
export async function isMinorAccount(client: PoolClient, userId: string): Promise<boolean> {
  return (await ownAges(client, userId)).some((age) => age < ADULT_AGE);
}

/** The caller's own profile and the household members they are primary guardian of. */
export async function householdMemberIds(client: PoolClient, userId: string): Promise<string[]> {
  const rows = await client.query<{ id: string }>(
    `SELECT m.id FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
     WHERE (m.account_id = $1 OR h.primary_guardian_account_id = $1) AND m.status <> 'archived'
     ORDER BY m.created_at, m.id`,
    [userId],
  );
  return rows.rows.map((row) => row.id);
}

export interface EntryPlayer {
  id: string;
  member_id: string | null;
  position: number;
  consent: 'accepted' | 'pending';
}

export interface EntryAccess {
  event_id: string;
  division_id: string;
  tenant_id: string;
  owner: string;
  players: EntryPlayer[];
  members: Map<string, MemberFacts>;
  /** Players the caller may act for: their own adult profile or a household member they are guardian of. */
  actionable: EntryPlayer[];
}

/**
 * Loads one entry for a player write on the service connection. Only the registrant and whoever may act for one of its
 * players get past this; a minor asking about their own entry is told why, everyone else learns nothing about it.
 */
export async function authorizeEntry(client: PoolClient, userId: string, entryId: string): Promise<EntryAccess> {
  const found = await client.query<Omit<EntryAccess, 'players' | 'members' | 'actionable'>>(
    `SELECT e.event_id, e.division_id, e.tenant_id, r.owner_user_id AS owner
     FROM mod_events.entry AS e JOIN mod_events.registration AS r ON r.id = e.registration_id WHERE e.id = $1`,
    [entryId],
  );
  const entry = found.rows[0];
  if (!entry) throw new ApiException(404, 'EVENT_NOT_FOUND');
  const players = await entryPlayers(client, entryId);
  const members = await loadMembers(
    client,
    players.flatMap((player) => (player.member_id ? [player.member_id] : [])),
  );
  const actionable = players.filter((player) => {
    const member = members.get(player.member_id ?? '');
    return member !== undefined && !actorRefusal(userId, member);
  });
  const related = entry.owner === userId || actionable.length > 0;
  if ((await isMinorAccount(client, userId)) && (related || [...members.values()].some((member) => member.accountId === userId))) {
    throw new ApiException(403, 'GUARDIAN_REQUIRED');
  }
  if (!related) throw new ApiException(404, 'EVENT_NOT_FOUND');
  return { ...entry, players, members, actionable };
}

export async function entryPlayers(client: PoolClient, entryId: string): Promise<EntryPlayer[]> {
  const rows = await client.query<EntryPlayer>(
    `SELECT id, member_id, position, consent FROM mod_events.entry_player WHERE entry_id = $1 ORDER BY position`,
    [entryId],
  );
  return rows.rows;
}
