import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ageYears } from '../../core/profiles/age';
import { publicName, type ListingMode } from './rankings.policy';

export interface Person {
  memberId: string;
  name: string | null;
  dateOfBirth: string | null;
  mode: ListingMode;
  code: string;
}

/** Gives every player a public code, and copies the birth year onto new ratings. Service connection. */
export async function ensureListed(client: PoolClient, memberIds: readonly string[]): Promise<void> {
  for (const memberId of memberIds) {
    await client.query(
      `INSERT INTO mod_rankings.listing (member_id, public_code) VALUES ($1, $2) ON CONFLICT (member_id) DO NOTHING`,
      [memberId, randomBytes(5).toString('hex').toUpperCase()],
    );
  }
}

export async function fillBirthYears(client: PoolClient, memberIds: readonly string[]): Promise<void> {
  await client.query(
    `UPDATE mod_rankings.rating AS r SET birth_year = extract(year FROM m.date_of_birth)::int
     FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       LEFT JOIN core_identity.users AS u ON u.id = coalesce(m.account_id, h.primary_guardian_account_id)
     WHERE r.member_id = m.id AND m.id = ANY($1::uuid[]) AND u.anonymized_at IS NULL`,
    [memberIds],
  );
}

export async function loadPeople(db: Pool | PoolClient, memberIds: readonly string[]): Promise<Map<string, Person>> {
  const rows = await db.query<Person>(
    `SELECT l.member_id AS "memberId", m.display_name AS name, to_char(m.date_of_birth, 'YYYY-MM-DD') AS "dateOfBirth",
            l.mode, l.public_code AS code
     FROM mod_rankings.listing AS l LEFT JOIN core_profiles.members AS m ON m.id = l.member_id
     WHERE l.member_id = ANY($1::uuid[])`,
    [memberIds],
  );
  return new Map(rows.rows.map((row) => [row.memberId, row]));
}

export function shownName(person: Person | undefined): string {
  if (!person) return '匿名选手';
  return publicName({ ...person, age: person.dateOfBirth ? ageYears(person.dateOfBirth) : null });
}

export function isAnonymousMinor(person: Person | undefined): boolean {
  if (!person?.dateOfBirth) return true;
  return person.mode !== 'named' && ageYears(person.dateOfBirth) < 18;
}

/** The account that hears about a player: their own, and the guardian while they are a minor. */
export async function accountsOf(client: PoolClient, memberIds: readonly string[]): Promise<string[]> {
  const rows = await client.query<{ user_id: string }>(
    `SELECT m.account_id AS user_id FROM core_profiles.members AS m WHERE m.id = ANY($1::uuid[]) AND m.account_id IS NOT NULL
     UNION
     SELECT h.primary_guardian_account_id FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
     WHERE m.id = ANY($1::uuid[]) AND (m.account_id IS NULL OR m.date_of_birth > current_date - interval '18 years')`,
    [memberIds],
  );
  return rows.rows.map((row) => row.user_id);
}
