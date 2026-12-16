import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { canonicalJson } from '../../core/kernel/openapi';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import type { AdminMatchQuery, CorrectInput, MatchInput, PlacementsInput, ReplayInput, VoidInput } from './rankings.dto';
import { lockPartitions, rateNewMatch, replay, type Partition } from './rankings.engine';
import { accountsOf, ensureListed, fillBirthYears, loadPeople } from './rankings.people';
import {
  CORRECTION_WINDOW_DAYS,
  DAY_MS,
  RECORD_LIMIT,
  RECORD_WINDOW_DAYS,
  validScore,
  type Discipline,
  type Outcome,
  type Side,
} from './rankings.policy';
import { asService, asTenant } from './rankings.tx';

export interface MatchRow {
  id: string;
  tenant_id: string;
  event_id: string;
  division_id: string | null;
  sport_id: string;
  discipline: Discipline;
  round_label: string;
  played_at: Date;
  outcome: Outcome;
  scores: [number, number][];
  winner_side: Side;
  status: 'recorded' | 'voided';
  version: number;
  players: { memberId: string; side: Side; position: number }[];
}

export const MATCH_SELECT = `SELECT m.id, m.tenant_id, m.event_id, m.division_id, m.sport_id, m.discipline, m.round_label,
  m.played_at, m.outcome, m.scores, m.winner_side, m.status, m.version,
  (SELECT json_agg(json_build_object('memberId', p.member_id, 'side', p.side, 'position', p.position) ORDER BY p.side, p.position)
   FROM mod_rankings.match_player AS p WHERE p.match_id = m.id) AS players
  FROM mod_rankings.match AS m`;

interface HostedEvent {
  id: string;
  tenant_id: string;
  venue_id: string;
  city_code: string;
  sport_id: string;
  rated: boolean;
  status: string;
  starts_at: Date;
  ends_at: Date;
}

/** Who is changing a result: the hosting club's staff, or the platform. */
type Actor = { type: 'staff'; userId: string; tenantId: string } | { type: 'admin'; userId: string };

@Injectable()
export class RankingsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async record(actor: TenantContext, key: string | string[] | undefined, input: MatchInput) {
    if (actor.merchantStatus !== 'verified') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
    if (typeof key !== 'string' || key.trim().length === 0 || key.length > 128) {
      throw new ApiException(400, 'IDEMPOTENCY_KEY_REQUIRED');
    }
    await this.limits.hit(`rankings:record:${actor.tenantId}`, RECORD_LIMIT, 60 * 60 * 1000, 'RATE_LIMITED');
    const hash = createHash('sha256').update(canonicalJson(input)).digest('hex');
    return withTransaction(this.pool, async (client) => {
      const event = await this.hostedEvent(client, input.eventId);
      if (!event || event.tenant_id !== actor.tenantId) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const partition: Partition = { sportId: event.sport_id, discipline: input.discipline };
      await lockPartitions(client, [partition]);

      const first = await client.query<{ id: string; request_hash: string }>(
        `SELECT id, request_hash FROM mod_rankings.match WHERE event_id = $1 AND client_key = $2`,
        [event.id, key],
      );
      if (first.rows[0]) {
        if (first.rows[0].request_hash !== hash) throw new ApiException(409, 'IDEMPOTENCY_KEY_REUSED');
        return this.result(client, first.rows[0].id);
      }
      if (!event.rated || !['published', 'completed'].includes(event.status)) throw new ApiException(422, 'EVENT_NOT_RATED');
      if (Date.now() > event.ends_at.getTime() + RECORD_WINDOW_DAYS * DAY_MS) throw new ApiException(409, 'RESULT_WINDOW_CLOSED');
      const members = await this.checkMatch(client, event, input, actor.userId);

      const matchId = randomUUID();
      await asTenant(client, actor.tenantId);
      await client.query(
        `INSERT INTO mod_rankings.match
           (id, tenant_id, event_id, division_id, venue_id, city_code, sport_id, discipline, round_label, played_at, outcome,
            scores, winner_side, recorded_by, client_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16)`,
        [
          matchId,
          actor.tenantId,
          event.id,
          input.divisionId,
          event.venue_id,
          event.city_code,
          event.sport_id,
          input.discipline,
          input.roundLabel,
          input.playedAt,
          input.outcome,
          JSON.stringify(input.scores),
          input.winner,
          actor.userId,
          key,
          hash,
        ],
      );
      await this.insertPlayers(client, actor.tenantId, matchId, input);
      await rateNewMatch(client, partition, matchId);
      await ensureListed(client, members);
      await fillBirthYears(client, members);
      await this.writeAudit(client, { type: 'staff', userId: actor.userId, tenantId: actor.tenantId }, 'rankings.match_recorded', matchId);
      await this.publish(client, 'rankings.match_recorded', { id: matchId, tenant_id: actor.tenantId, event_id: event.id }, members);
      return this.result(client, matchId);
    });
  }

  correct(actor: TenantContext, matchId: string, input: CorrectInput) {
    this.assertVerified(actor);
    return this.change({ type: 'staff', userId: actor.userId, tenantId: actor.tenantId }, matchId, input, input);
  }

  voidMatch(actor: TenantContext, matchId: string, input: VoidInput) {
    this.assertVerified(actor);
    return this.change({ type: 'staff', userId: actor.userId, tenantId: actor.tenantId }, matchId, input, null);
  }

  adminCorrect(adminId: string, matchId: string, input: CorrectInput) {
    return this.change({ type: 'admin', userId: adminId }, matchId, input, input);
  }

  adminVoid(adminId: string, matchId: string, input: VoidInput) {
    return this.change({ type: 'admin', userId: adminId }, matchId, input, null);
  }

  async adminReplay(adminId: string, input: ReplayInput) {
    return withTransaction(this.pool, async (client) => {
      const partition = { sportId: input.sport, discipline: input.discipline };
      await lockPartitions(client, [partition]);
      const matches = await replay(client, partition);
      await this.audit.append({
        actorType: 'admin',
        actorId: adminId,
        action: 'rankings.replayed',
        targetType: 'rating_partition',
        targetId: `${input.sport}:${input.discipline}`,
        metadata: { reason: input.reason, matches },
        client,
      });
      return { sport: input.sport, discipline: input.discipline, matches };
    });
  }

  /** The host club's matches of one event, with full names and every earlier version. */
  async eventMatches(actor: TenantContext, eventId: string) {
    return withTransaction(this.pool, async (client) => {
      const event = await this.hostedEvent(client, eventId);
      if (!event || event.tenant_id !== actor.tenantId) throw new ApiException(404, 'EVENT_NOT_FOUND');
      await asTenant(client, actor.tenantId);
      const matches = await client.query<MatchRow>(`${MATCH_SELECT} WHERE m.event_id = $1 ORDER BY m.played_at, m.id`, [eventId]);
      const revisions = await client.query<{ match_id: string; version: number; before: unknown; reason: string; created_at: Date }>(
        `SELECT match_id, version, before, reason, created_at FROM mod_rankings.match_revision
         WHERE match_id = ANY($1::uuid[]) ORDER BY version`,
        [matches.rows.map((row) => row.id)],
      );
      await asService(client);
      const names = await this.fullNames(client, matches.rows);
      return {
        items: matches.rows.map((row) => ({
          ...matchView(row),
          players: row.players.map((player) => ({ ...player, name: names.get(player.memberId) ?? '' })),
          revisions: revisions.rows
            .filter((revision) => revision.match_id === row.id)
            .map((revision) => ({
              version: revision.version,
              before: revision.before,
              reason: revision.reason,
              createdAt: revision.created_at.toISOString(),
            })),
        })),
      };
    });
  }

  async adminList(query: AdminMatchQuery) {
    const rows = await this.pool.query<MatchRow>(
      `${MATCH_SELECT} WHERE $1::uuid IS NULL OR m.event_id = $1::uuid ORDER BY m.created_at DESC, m.id LIMIT $2 OFFSET $3`,
      [query.eventId ?? null, query.limit, query.offset],
    );
    const names = await this.fullNames(this.pool, rows.rows);
    return {
      items: rows.rows.map((row) => ({
        ...matchView(row),
        tenantId: row.tenant_id,
        players: row.players.map((player) => ({ ...player, name: names.get(player.memberId) ?? '' })),
      })),
    };
  }

  /** Final places of one division, for display only. */
  async placements(actor: TenantContext, eventId: string, divisionId: string, input: PlacementsInput) {
    this.assertVerified(actor);
    return withTransaction(this.pool, async (client) => {
      const event = await this.hostedEvent(client, eventId);
      if (!event || event.tenant_id !== actor.tenantId) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const division = await client.query(`SELECT 1 FROM mod_events.division WHERE id = $1 AND event_id = $2 FOR UPDATE`, [
        divisionId,
        eventId,
      ]);
      if (division.rows.length === 0) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const ids = input.placements.map((item) => item.entryId);
      const entered = await client.query(
        `SELECT id FROM mod_events.entry WHERE division_id = $1 AND status = 'confirmed' AND id = ANY($2::uuid[])`,
        [divisionId, ids],
      );
      if (new Set(ids).size !== ids.length || entered.rows.length !== ids.length) throw new ApiException(422, 'PLAYER_NOT_ENTERED');
      await client.query(`UPDATE mod_events.entry SET placement = NULL WHERE division_id = $1 AND tenant_id = $2`, [
        divisionId,
        actor.tenantId,
      ]);
      for (const item of input.placements) {
        await client.query(`UPDATE mod_events.entry SET placement = $2 WHERE id = $1`, [item.entryId, item.placement]);
      }
      const placed = await client.query<{ member_id: string }>(
        `SELECT member_id FROM mod_events.entry_player WHERE entry_id = ANY($1::uuid[]) AND member_id IS NOT NULL`,
        [ids],
      );
      // A placed player appears publicly, so needs a public code even without a recorded match.
      await ensureListed(
        client,
        placed.rows.map((row) => row.member_id),
      );
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'rankings.placements_set',
        targetType: 'division',
        targetId: divisionId,
        metadata: { eventId, count: ids.length },
        client,
      });
      return { divisionId, placements: input.placements };
    });
  }

  // ---- Internals -------------------------------------------------------------------------------

  /** Correction (`next`) or void (`null`): keep the old version, replay, notify. */
  private async change(actor: Actor, matchId: string, input: VoidInput, next: CorrectInput | null) {
    return withTransaction(this.pool, async (client) => {
      const found = await client.query<MatchRow>(`${MATCH_SELECT} WHERE m.id = $1`, [matchId]);
      const seen = found.rows[0];
      if (!seen || (actor.type === 'staff' && seen.tenant_id !== actor.tenantId)) throw new ApiException(404, 'MATCH_NOT_FOUND');
      const event = await this.hostedEvent(client, seen.event_id);
      if (!event) throw new ApiException(404, 'MATCH_NOT_FOUND');
      const partitions: Partition[] = [{ sportId: seen.sport_id, discipline: seen.discipline }];
      if (next && next.discipline !== seen.discipline) partitions.push({ sportId: seen.sport_id, discipline: next.discipline });
      await lockPartitions(client, partitions);

      // Read again under the lock: another correction may have run.
      await client.query(`SELECT 1 FROM mod_rankings.match WHERE id = $1 FOR UPDATE`, [matchId]);
      const before = (await client.query<MatchRow>(`${MATCH_SELECT} WHERE m.id = $1`, [matchId])).rows[0];
      if (!before) throw new ApiException(404, 'MATCH_NOT_FOUND');
      if (before.status === 'voided') throw new ApiException(409, 'MATCH_VOIDED');
      // A changed discipline would also mean the wrong partition is locked.
      if (before.version !== input.version || before.discipline !== seen.discipline) throw new ApiException(409, 'VERSION_CONFLICT');
      if (actor.type === 'staff') {
        if (Date.now() > before.played_at.getTime() + CORRECTION_WINDOW_DAYS * DAY_MS) {
          throw new ApiException(409, 'RESULT_WINDOW_CLOSED');
        }
        await this.refuseOwnHousehold(
          client,
          actor.userId,
          before.players.map((player) => player.memberId),
        );
      }
      const members = next
        ? await this.checkMatch(
            client,
            event,
            { ...next, eventId: event.id },
            actor.type === 'staff' ? actor.userId : null,
            // Those already on the match stay correctable after their entry or the event is cancelled.
            before.players.map((player) => player.memberId),
          )
        : [];

      await asTenant(client, before.tenant_id);
      if (next) {
        await client.query(
          `UPDATE mod_rankings.match SET division_id = $2, discipline = $3, round_label = $4, played_at = $5, outcome = $6,
             scores = $7::jsonb, winner_side = $8, version = version + 1, updated_at = now()
           WHERE id = $1`,
          [matchId, next.divisionId, next.discipline, next.roundLabel, next.playedAt, next.outcome, JSON.stringify(next.scores), next.winner],
        );
        await client.query(`DELETE FROM mod_rankings.match_player WHERE match_id = $1`, [matchId]);
        await this.insertPlayers(client, before.tenant_id, matchId, next);
      } else {
        await client.query(`UPDATE mod_rankings.match SET status = 'voided', version = version + 1, updated_at = now() WHERE id = $1`, [
          matchId,
        ]);
      }
      const after = (await client.query<MatchRow>(`${MATCH_SELECT} WHERE m.id = $1`, [matchId])).rows[0] as MatchRow;
      await client.query(
        `INSERT INTO mod_rankings.match_revision (id, tenant_id, match_id, version, before, after, reason, actor_id, actor_type)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
        [
          randomUUID(),
          before.tenant_id,
          matchId,
          after.version,
          JSON.stringify(matchView(before)),
          JSON.stringify(matchView(after)),
          input.reason,
          actor.userId,
          actor.type,
        ],
      );
      await asService(client);
      for (const partition of partitions) await replay(client, partition);
      await ensureListed(client, members);
      await fillBirthYears(client, members);
      const action = next ? 'rankings.match_corrected' : 'rankings.match_voided';
      await this.writeAudit(client, actor, action, matchId, { reason: input.reason });
      const affected = [...new Set([...before.players.map((player) => player.memberId), ...members])];
      await this.publish(client, 'rankings.match_corrected', before, affected);
      return this.result(client, matchId);
    });
  }

  /** R1, R3 and R4. Returns the members who played. */
  private async checkMatch(
    client: PoolClient,
    event: HostedEvent,
    input: MatchInput,
    recorder: string | null,
    played: readonly string[] = [],
  ): Promise<string[]> {
    const playedAt = new Date(input.playedAt).getTime();
    if (
      playedAt < event.starts_at.getTime() - 60 * 60 * 1000 ||
      playedAt > event.ends_at.getTime() + DAY_MS ||
      playedAt > Date.now() + 5 * 60 * 1000
    ) {
      throw new ApiException(422, 'INVALID_PLAYED_AT');
    }
    const size = input.discipline === 'singles' ? 1 : 2;
    const members = [...input.sideA, ...input.sideB];
    if (input.sideA.length !== size || input.sideB.length !== size || new Set(members).size !== members.length) {
      throw new ApiException(422, 'INVALID_SIDES');
    }
    if (input.divisionId) {
      const division = await client.query(`SELECT 1 FROM mod_events.division WHERE id = $1 AND event_id = $2 AND discipline = $3`, [
        input.divisionId,
        event.id,
        input.discipline,
      ]);
      if (division.rows.length === 0) throw new ApiException(422, 'INVALID_SIDES');
    }
    const entered = await client.query<{ member_id: string }>(
      `SELECT DISTINCT p.member_id FROM mod_events.entry_player AS p
         JOIN mod_events.entry AS e ON e.id = p.entry_id
         JOIN mod_events.division AS d ON d.id = e.division_id
       WHERE e.event_id = $1 AND e.status = 'confirmed' AND p.active AND p.consent = 'accepted'
         AND d.discipline = $2 AND ($3::uuid IS NULL OR e.division_id = $3::uuid) AND p.member_id = ANY($4::uuid[])`,
      [event.id, input.discipline, input.divisionId, members],
    );
    const allowed = new Set([...played, ...entered.rows.map((row) => row.member_id)]);
    if (members.some((id) => !allowed.has(id))) throw new ApiException(422, 'PLAYER_NOT_ENTERED');
    if (recorder) await this.refuseOwnHousehold(client, recorder, members);
    if (!validScore(event.sport_id, input.outcome, input.winner, input.scores)) throw new ApiException(422, 'INVALID_SCORE');
    return members;
  }

  private async refuseOwnHousehold(client: PoolClient, userId: string, members: readonly string[]): Promise<void> {
    const own = await client.query(
      `SELECT 1 FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE m.id = ANY($2::uuid[]) AND (
         h.primary_guardian_account_id = $1 OR m.account_id = $1
         OR EXISTS (SELECT 1 FROM core_profiles.members AS mine WHERE mine.household_id = m.household_id AND mine.account_id = $1))
       LIMIT 1`,
      [userId, members],
    );
    if (own.rows.length > 0) throw new ApiException(403, 'SELF_MATCH_FORBIDDEN');
  }

  /** The event row, share-locked so it cannot be cancelled while a result is written. Service connection. */
  private async hostedEvent(client: PoolClient, eventId: string): Promise<HostedEvent | undefined> {
    const found = await client.query<HostedEvent>(
      `SELECT e.id, e.tenant_id, e.venue_id, v.city_code, e.sport_id, e.rated, e.status, e.starts_at, e.ends_at
       FROM mod_events.event AS e JOIN mod_clubs.venue AS v ON v.id = e.venue_id
       WHERE e.id = $1 FOR SHARE OF e`,
      [eventId],
    );
    return found.rows[0];
  }

  private async insertPlayers(
    client: PoolClient,
    tenantId: string,
    matchId: string,
    input: { sideA: string[]; sideB: string[] },
  ): Promise<void> {
    for (const [side, ids] of [
      ['a', input.sideA],
      ['b', input.sideB],
    ] as const) {
      for (const [index, memberId] of ids.entries()) {
        await client.query(
          `INSERT INTO mod_rankings.match_player (match_id, tenant_id, member_id, side, position) VALUES ($1, $2, $3, $4, $5)`,
          [matchId, tenantId, memberId, side, index + 1],
        );
      }
    }
  }

  /** The match and what it moved, for staff. */
  private async result(client: PoolClient, matchId: string) {
    await asService(client);
    const match = (await client.query<MatchRow>(`${MATCH_SELECT} WHERE m.id = $1`, [matchId])).rows[0] as MatchRow;
    const changes = await client.query<{ member_id: string; before: string; delta: string; after: string; k: number }>(
      `SELECT member_id, before, delta, after, k FROM mod_rankings.rating_change WHERE match_id = $1 ORDER BY member_id`,
      [matchId],
    );
    return {
      ...matchView(match),
      players: match.players,
      changes: changes.rows.map((row) => ({
        memberId: row.member_id,
        before: Number(row.before),
        delta: Number(row.delta),
        after: Number(row.after),
        k: row.k,
      })),
    };
  }

  private async fullNames(db: Pool | PoolClient, matches: readonly MatchRow[]): Promise<Map<string, string>> {
    const people = await loadPeople(
      db,
      matches.flatMap((row) => row.players.map((player) => player.memberId)),
    );
    return new Map([...people].map(([id, person]) => [id, person.name ?? '']));
  }

  private async publish(
    client: PoolClient,
    name: 'rankings.match_recorded' | 'rankings.match_corrected',
    match: { id: string; tenant_id: string; event_id: string },
    members: readonly string[],
  ): Promise<void> {
    await this.events.publish(
      name,
      {
        matchId: match.id,
        eventId: match.event_id,
        tenantId: match.tenant_id,
        userIds: await accountsOf(client, members),
        occurredAt: new Date().toISOString(),
      },
      client,
    );
  }

  private assertVerified(actor: TenantContext): void {
    if (actor.merchantStatus !== 'verified') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
  }

  private async writeAudit(
    client: PoolClient,
    actor: Actor,
    action: string,
    matchId: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.append({
      actorType: actor.type === 'admin' ? 'admin' : 'user',
      actorId: actor.userId,
      action,
      targetType: 'match',
      targetId: matchId,
      metadata,
      client,
    });
  }
}

export function matchView(row: MatchRow) {
  return {
    id: row.id,
    eventId: row.event_id,
    divisionId: row.division_id,
    sportId: row.sport_id,
    discipline: row.discipline,
    roundLabel: row.round_label,
    playedAt: row.played_at.toISOString(),
    outcome: row.outcome,
    scores: row.scores,
    winner: row.winner_side,
    status: row.status,
    version: row.version,
    sideA: row.players.filter((player) => player.side === 'a').map((player) => player.memberId),
    sideB: row.players.filter((player) => player.side === 'b').map((player) => player.memberId),
  };
}
