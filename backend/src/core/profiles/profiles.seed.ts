import type { Pool, PoolClient } from 'pg';

export function allowsDemoSeed(appEnv: string): boolean {
  return appEnv === 'local' || appEnv === 'sandbox';
}

const HOUSEHOLD_ID = '00000000-0000-4000-8000-0000000000c1';
const CHILD_ID = '00000000-0000-4000-8000-0000000000c2';
const SELF_ID = '00000000-0000-4000-8000-0000000000c3';
const GUARDIAN_ID = '00000000-0000-4000-8000-0000000000c4';

export async function seedDemoProfiles(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO core_profiles.households (id, name, primary_guardian_account_id)
       VALUES ($1, '林家', $2)
       ON CONFLICT (id) DO NOTHING`,
      [HOUSEHOLD_ID, GUARDIAN_ID],
    );
    await insertMember(client, {
      id: CHILD_ID,
      who: 'child',
      name: '林子涵',
      sex: 'female',
      dob: '2014-08-01',
      status: 'pending_consent',
      accountId: null,
    });
    await insertMember(client, {
      id: SELF_ID,
      who: 'self',
      name: '林先生',
      sex: 'male',
      dob: '1984-03-01',
      status: 'active',
      accountId: GUARDIAN_ID,
    });
    await client.query(
      `INSERT INTO core_profiles.body_facts_current (member_id, height_cm, weight_kg, foot_length_cm)
       VALUES ($1, 152, 40, 23.5)
       ON CONFLICT (member_id) DO NOTHING`,
      [CHILD_ID],
    );
    await insertHistory(client, CHILD_ID, 'height', 143, 'store_measured', '2025-12-15T04:00:00Z');
    await insertHistory(client, CHILD_ID, 'height', 148, 'store_measured', '2026-06-15T04:00:00Z');
    await insertHistory(client, CHILD_ID, 'height', 152, 'store_measured', '2026-12-01T04:00:00Z');
    await insertHistory(client, CHILD_ID, 'weight', 40, 'guardian_entered', '2026-12-01T04:00:00Z');
    await insertSource(client, CHILD_ID, null, 'height', '身高 152cm', 'store_measured', '2026-12-01T04:00:00Z');
    await insertSource(client, CHILD_ID, null, 'weight', '体重 40kg', 'guardian_entered', '2026-12-01T04:00:00Z');
    await client.query(
      `INSERT INTO core_profiles.sport_profiles (member_id, sport_id, fields, level_label)
       VALUES ($1, 'fencing', $2::jsonb, '市级青少年赛事')
       ON CONFLICT (member_id, sport_id) DO NOTHING`,
      [CHILD_ID, JSON.stringify({ weapon: 'foil', hand: 'left', grip: 'french', lvl: '市级青少年赛事' })],
    );
    await insertSource(client, CHILD_ID, 'fencing', 'weapon', '剑种 花剑', 'guardian_entered', '2026-12-01T04:00:00Z');
    await insertSource(client, CHILD_ID, 'fencing', 'hand', '持剑手 左手', 'guardian_entered', '2026-12-01T04:00:00Z');
    await insertSource(client, CHILD_ID, 'fencing', 'grip', '握把 法式', 'guardian_entered', '2026-12-01T04:00:00Z');
    await insertSource(client, CHILD_ID, 'fencing', 'lvl', '参赛级别 市级青少年赛事', 'guardian_entered', '2026-12-01T04:00:00Z');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertMember(
  client: PoolClient,
  input: { id: string; who: string; name: string; sex: string; dob: string; status: string; accountId: string | null },
): Promise<void> {
  await client.query(
    `INSERT INTO core_profiles.members (id, household_id, account_id, who, display_name, sex, date_of_birth, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING`,
    [input.id, HOUSEHOLD_ID, input.accountId, input.who, input.name, input.sex, input.dob, input.status],
  );
}

async function insertHistory(
  client: PoolClient,
  memberId: string,
  fact: string,
  value: number,
  source: string,
  recordedAt: string,
): Promise<void> {
  const existing = await client.query(
    `SELECT 1 FROM core_profiles.body_fact_history WHERE member_id = $1 AND fact = $2 AND recorded_at = $3`,
    [memberId, fact, recordedAt],
  );
  if ((existing.rowCount ?? 0) > 0) return;
  await client.query(
    `INSERT INTO core_profiles.body_fact_history (member_id, fact, value, source, recorded_at) VALUES ($1, $2, $3, $4, $5)`,
    [memberId, fact, value, source, recordedAt],
  );
}

async function insertSource(
  client: PoolClient,
  memberId: string,
  sportId: string | null,
  field: string,
  label: string,
  source: string,
  recordedAt: string,
): Promise<void> {
  const existing = await client.query(
    `SELECT 1 FROM core_profiles.profile_field_sources WHERE member_id = $1 AND field_key = $2 AND recorded_at = $3`,
    [memberId, field, recordedAt],
  );
  if ((existing.rowCount ?? 0) > 0) return;
  await client.query(
    `INSERT INTO core_profiles.profile_field_sources (id, member_id, sport_id, field_key, display_label, source, recorded_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
    [memberId, sportId, field, label, source, recordedAt],
  );
}
