import type { PoolClient } from 'pg';
import { applyMatch, type Change, type Discipline, type Side, type Standing } from './rankings.policy';
import { asEngine, asService } from './rankings.tx';

/*
 * The ratings of one sport and discipline are a cache of the replay of its counted matches in (played_at, id) order.
 * Every writer holds the partition lock for its whole transaction.
 */

export interface Partition {
  sportId: string;
  discipline: Discipline;
}

/** Sorted, so two writers that need two partitions cannot deadlock. */
export async function lockPartitions(client: PoolClient, partitions: readonly Partition[]): Promise<void> {
  for (const key of [...new Set(partitions.map((item) => `rankings:${item.sportId}:${item.discipline}`))].sort()) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [key]);
  }
}

interface CountedRow {
  id: string;
  played_at: Date;
  winner_side: Side;
  players: { memberId: string; side: Side }[];
}

const COUNTED = `FROM mod_rankings.match AS m
  WHERE m.sport_id = $1 AND m.discipline = $2 AND m.status = 'recorded' AND m.outcome <> 'walkover'`;

const PLAYERS = `(SELECT json_agg(json_build_object('memberId', p.member_id, 'side', p.side) ORDER BY p.side, p.position)
  FROM mod_rankings.match_player AS p WHERE p.match_id = m.id) AS players`;

/**
 * Adds one newly recorded match. In order it is applied on top of the stored ratings; if any of its players already
 * has a later match, the whole partition is replayed.
 */
export async function rateNewMatch(client: PoolClient, partition: Partition, matchId: string): Promise<void> {
  await asEngine(client);
  const { sportId, discipline } = partition;
  const found = await client.query<CountedRow>(
    `SELECT m.id, m.played_at, m.winner_side, ${PLAYERS} ${COUNTED} AND m.id = $3`,
    [sportId, discipline, matchId],
  );
  const match = found.rows[0];
  if (match) {
    const members = match.players.map((player) => player.memberId);
    const later = await client.query(
      `SELECT 1 ${COUNTED} AND (m.played_at, m.id) > (SELECT n.played_at, n.id FROM mod_rankings.match AS n WHERE n.id = $3)
         AND EXISTS (SELECT 1 FROM mod_rankings.match_player AS p WHERE p.match_id = m.id AND p.member_id = ANY($4::uuid[]))
       LIMIT 1`,
      [sportId, discipline, matchId, members],
    );
    if (later.rows.length > 0) {
      await replay(client, partition);
      return;
    }
    const stored = await client.query<{ member_id: string; rating: string; matches: number; wins: number; last_match_at: Date }>(
      `SELECT member_id, rating, matches, wins, last_match_at FROM mod_rankings.rating
       WHERE sport_id = $1 AND discipline = $2 AND member_id = ANY($3::uuid[])`,
      [sportId, discipline, members],
    );
    const standings = new Map<string, Standing>(
      stored.rows.map((row) => [row.member_id, { rating: Number(row.rating), matches: row.matches, wins: row.wins }]),
    );
    const changes = applyMatch(standings, match.players, match.winner_side);
    const played = new Map(members.map((id) => [id, match.played_at]));
    await store(client, partition, standings, played, changes.map((change) => ({ ...change, matchId })));
  }
  await asService(client);
}

/** Rebuilds every rating and change of one partition. */
export async function replay(client: PoolClient, partition: Partition): Promise<number> {
  await asEngine(client);
  const { sportId, discipline } = partition;
  const matches = await client.query<CountedRow>(
    `SELECT m.id, m.played_at, m.winner_side, ${PLAYERS} ${COUNTED} ORDER BY m.played_at, m.id`,
    [sportId, discipline],
  );
  const standings = new Map<string, Standing>();
  const played = new Map<string, Date>();
  const changes: (Change & { matchId: string })[] = [];
  for (const match of matches.rows) {
    for (const change of applyMatch(standings, match.players, match.winner_side)) {
      changes.push({ ...change, matchId: match.id });
      played.set(change.memberId, match.played_at);
    }
  }
  await client.query(`DELETE FROM mod_rankings.rating_change WHERE sport_id = $1 AND discipline = $2`, [sportId, discipline]);
  await client.query(`DELETE FROM mod_rankings.rating WHERE sport_id = $1 AND discipline = $2 AND NOT (member_id = ANY($3::uuid[]))`, [
    sportId,
    discipline,
    [...standings.keys()],
  ]);
  await store(client, partition, standings, played, changes);
  await asService(client);
  return matches.rows.length;
}

async function store(
  client: PoolClient,
  partition: Partition,
  standings: Map<string, Standing>,
  played: Map<string, Date>,
  changes: readonly (Change & { matchId: string })[],
): Promise<void> {
  const ratings = [...standings].map(([memberId, standing]) => ({
    member_id: memberId,
    ...standing,
    last_match_at: played.get(memberId)?.toISOString(),
  }));
  // The birth year is written by the service, not the replay, and is left alone here.
  await client.query(
    `INSERT INTO mod_rankings.rating (member_id, sport_id, discipline, rating, matches, wins, last_match_at)
     SELECT x.member_id, $1, $2, x.rating, x.matches, x.wins, x.last_match_at
     FROM jsonb_to_recordset($3::jsonb) AS x(member_id uuid, rating numeric, matches integer, wins integer, last_match_at timestamptz)
     ON CONFLICT (member_id, sport_id, discipline) DO UPDATE
       SET rating = excluded.rating, matches = excluded.matches, wins = excluded.wins,
           last_match_at = excluded.last_match_at, updated_at = now()`,
    [partition.sportId, partition.discipline, JSON.stringify(ratings)],
  );
  await client.query(
    `INSERT INTO mod_rankings.rating_change (match_id, member_id, sport_id, discipline, before, delta, after, k)
     SELECT x."matchId", x."memberId", $1, $2, x.before, x.delta, x.after, x.k
     FROM jsonb_to_recordset($3::jsonb) AS x("matchId" uuid, "memberId" uuid, before numeric, delta numeric, after numeric, k integer)`,
    [partition.sportId, partition.discipline, JSON.stringify(changes)],
  );
}
