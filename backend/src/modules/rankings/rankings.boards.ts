import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { currentIp } from '../../core/kernel/http/request-context';
import { shanghaiDay } from '../../core/kernel/security/hash';
import { ageYears } from '../../core/profiles/age';
import { cityName } from '../clubs/clubs.regions';
import { PUBLIC_HOST_JOIN } from '../events/events.entries';
import { withPublicEventsTransaction } from '../events/events.tx';
import type { BoardQuery } from './rankings.dto';
import { ensureListed, isAnonymousMinor, loadPeople, shownName } from './rankings.people';
import { AGE_BANDS, BOARD_MIN_MATCHES, BOARD_READ_LIMIT, PROVISIONAL_MATCHES } from './rankings.policy';
import { MATCH_SELECT, type MatchRow } from './rankings.service';

interface Ranked {
  member_id: string;
  rank: number;
  rating: string;
  matches: number;
  wins: number;
  club: string | null;
  city_code: string | null;
  delta30d: string;
  total: number;
}

/**
 * R11: a member's club and city are those of the venue where they played most counted matches in the last 365 days,
 * the latest one on a tie. Computed on read, so it is never stale.
 */
const RANKED = `WITH home AS (
    SELECT DISTINCT ON (member_id) member_id, tenant_id, city_code FROM (
      SELECT p.member_id, m.tenant_id, m.city_code, m.venue_id, count(*) AS n, max(m.played_at) AS latest
      FROM mod_rankings.match AS m JOIN mod_rankings.match_player AS p ON p.match_id = m.id
      WHERE m.sport_id = $1 AND m.discipline = $2 AND m.status = 'recorded' AND m.outcome <> 'walkover'
        AND m.played_at > now() - interval '365 days'
      GROUP BY p.member_id, m.tenant_id, m.city_code, m.venue_id
    ) AS played ORDER BY member_id, n DESC, latest DESC
  )
  SELECT r.member_id, r.rating, r.matches, r.wins, h.tenant_id, h.city_code, r.birth_year, r.updated_at,
         row_number() OVER (ORDER BY r.rating DESC, r.matches DESC, r.last_match_at, r.member_id)::int AS rank,
         count(*) OVER ()::int AS total
  FROM mod_rankings.rating AS r LEFT JOIN home AS h ON h.member_id = r.member_id
  WHERE r.sport_id = $1 AND r.discipline = $2 AND r.matches >= ${BOARD_MIN_MATCHES}`;

/** Public reads and listing preferences. Every name leaves through `shownName` (R13). */
@Injectable()
export class RankingsBoards {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async board(query: BoardQuery) {
    await this.limitPublicRead();
    // A club plus a two-year age band can single a child out, so the two do not combine for minors.
    if (query.clubId && query.ageGroup && AGE_BANDS[query.ageGroup][1] < 18) throw new ApiException(400, 'VALIDATION_FAILED', 'ageGroup');
    const offset = query.cursor ? Number(Buffer.from(query.cursor, 'base64url').toString('utf8')) : 0;
    if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw new ApiException(400, 'VALIDATION_FAILED');
    const year = Number(shanghaiDay().slice(0, 4));
    const band = query.ageGroup ? AGE_BANDS[query.ageGroup] : null;
    const rows = await this.pool.query<Ranked>(
      `WITH ranked AS (${RANKED}
           AND ($3::text IS NULL OR h.city_code = $3)
           AND ($4::uuid IS NULL OR h.tenant_id = $4::uuid)
           AND ($5::int IS NULL OR r.birth_year BETWEEN $5::int AND $6::int))
       SELECT x.member_id, x.rank, x.rating, x.matches, x.wins, x.city_code, x.total, p.display_name AS club,
              coalesce((SELECT sum(c.delta) FROM mod_rankings.rating_change AS c JOIN mod_rankings.match AS m ON m.id = c.match_id
                        WHERE c.member_id = x.member_id AND c.sport_id = $1 AND c.discipline = $2
                          AND m.played_at > now() - interval '30 days'), 0) AS delta30d
       FROM ranked AS x
         LEFT JOIN mod_clubs.club_profile AS p ON p.tenant_id = x.tenant_id AND p.status = 'published'
       ORDER BY x.rank
       LIMIT $7 OFFSET $8`,
      [
        query.sport,
        query.discipline,
        query.cityCode ?? null,
        query.clubId ?? null,
        band ? year - band[1] : null,
        band ? year - band[0] : null,
        query.limit,
        offset,
      ],
    );
    const people = await loadPeople(
      this.pool,
      rows.rows.map((row) => row.member_id),
    );
    const updated = await this.pool.query<{ at: Date | null }>(
      `SELECT max(updated_at) AS at FROM mod_rankings.rating WHERE sport_id = $1 AND discipline = $2`,
      [query.sport, query.discipline],
    );
    const next = offset + rows.rows.length;
    return {
      items: rows.rows.map((row) => ({
        rank: row.rank,
        code: people.get(row.member_id)?.code ?? '',
        name: shownName(people.get(row.member_id)),
        // Nothing places an anonymous child: no club and no city beside their rating.
        club: isAnonymousMinor(people.get(row.member_id)) ? null : row.club,
        cityName: row.city_code && !isAnonymousMinor(people.get(row.member_id)) ? cityName(row.city_code) : null,
        rating: Math.round(Number(row.rating)),
        matches: row.matches,
        wins: row.wins,
        delta30d: Math.round(Number(row.delta30d)),
      })),
      nextCursor: next < (rows.rows[0]?.total ?? 0) ? Buffer.from(String(next)).toString('base64url') : null,
      updatedAt: updated.rows[0]?.at?.toISOString() ?? null,
    };
  }

  /** Matches and places of a public event, with R13 names and no member ids. */
  async eventResults(eventId: string) {
    await this.limitPublicRead();
    // Public exactly when the event page is: published or completed, not hidden, and the host club listed.
    const listed = await withPublicEventsTransaction(this.pool, async (client) => {
      const found = await client.query(`SELECT 1 FROM mod_events.event AS e ${PUBLIC_HOST_JOIN} WHERE e.id = $1`, [eventId]);
      return found.rows.length > 0;
    });
    if (!listed) throw new ApiException(404, 'EVENT_NOT_FOUND');
    const matches = await this.pool.query<MatchRow>(
      `${MATCH_SELECT} WHERE m.event_id = $1 AND m.status = 'recorded' ORDER BY m.played_at, m.id`,
      [eventId],
    );
    const placed = await this.pool.query<{ division_id: string; division_name: string; placement: number; members: string[] }>(
      `SELECT e.division_id, d.name AS division_name, e.placement, array_agg(p.member_id ORDER BY p.position) AS members
       FROM mod_events.entry AS e
         JOIN mod_events.division AS d ON d.id = e.division_id
         JOIN mod_events.entry_player AS p ON p.entry_id = e.id AND p.active AND p.member_id IS NOT NULL
       WHERE e.event_id = $1 AND e.status = 'confirmed' AND e.placement IS NOT NULL
       GROUP BY e.id, d.name ORDER BY d.name, e.placement, e.id`,
      [eventId],
    );
    const ids = [
      ...matches.rows.flatMap((row) => row.players.map((player) => player.memberId)),
      ...placed.rows.flatMap((row) => row.members),
    ];
    const people = await loadPeople(this.pool, ids);
    const names = (row: MatchRow, side: 'a' | 'b') =>
      row.players.filter((player) => player.side === side).map((player) => shownName(people.get(player.memberId)));
    return {
      matches: matches.rows.map((row) => ({
        id: row.id,
        divisionId: row.division_id,
        discipline: row.discipline,
        roundLabel: row.round_label,
        playedAt: row.played_at.toISOString(),
        outcome: row.outcome,
        scores: row.scores,
        winner: row.winner_side,
        sideA: names(row, 'a'),
        sideB: names(row, 'b'),
      })),
      placements: placed.rows.map((row) => ({
        divisionId: row.division_id,
        divisionName: row.division_name,
        placement: row.placement,
        names: row.members.map((id) => shownName(people.get(id))),
      })),
    };
  }

  /** One member's numbers and history, for the guardian or the adult themselves. */
  async member(userId: string, memberId: string) {
    const person = await this.authorize(userId, memberId);
    await withTransaction(this.pool, (client) => ensureListed(client, [memberId]));
    const listed = (await loadPeople(this.pool, [memberId])).get(memberId);
    const ratings = await this.pool.query<{ sport_id: string; discipline: string; rating: string; matches: number; wins: number }>(
      `SELECT sport_id, discipline, rating, matches, wins FROM mod_rankings.rating WHERE member_id = $1
       ORDER BY sport_id, discipline`,
      [memberId],
    );
    const items = [];
    for (const row of ratings.rows) {
      const rank = await this.pool.query<{ rank: number }>(
        `WITH ranked AS (${RANKED}) SELECT rank FROM ranked WHERE member_id = $3`,
        [row.sport_id, row.discipline, memberId],
      );
      const changes = await this.pool.query<{
        match_id: string;
        played_at: Date;
        delta: string;
        after: string;
        won: boolean;
        event_id: string;
        title: string;
      }>(
        `SELECT c.match_id, m.played_at, c.delta, c.after, (p.side = m.winner_side) AS won, e.id AS event_id, e.title
         FROM mod_rankings.rating_change AS c
           JOIN mod_rankings.match AS m ON m.id = c.match_id
           JOIN mod_rankings.match_player AS p ON p.match_id = c.match_id AND p.member_id = c.member_id
           JOIN mod_events.event AS e ON e.id = m.event_id
         WHERE c.member_id = $1 AND c.sport_id = $2 AND c.discipline = $3
         ORDER BY m.played_at DESC, m.id DESC LIMIT 20`,
        [memberId, row.sport_id, row.discipline],
      );
      items.push({
        sportId: row.sport_id,
        discipline: row.discipline,
        rating: Math.round(Number(row.rating)),
        matches: row.matches,
        wins: row.wins,
        provisional: row.matches < PROVISIONAL_MATCHES,
        rank: rank.rows[0]?.rank ?? null,
        changes: changes.rows.map((change) => ({
          matchId: change.match_id,
          eventId: change.event_id,
          eventTitle: change.title,
          playedAt: change.played_at.toISOString(),
          delta: Math.round(Number(change.delta)),
          rating: Math.round(Number(change.after)),
          won: change.won,
        })),
      });
    }
    return {
      memberId,
      minor: ageYears(person.dateOfBirth) < 18,
      listing: { mode: listed?.mode ?? 'default', code: listed?.code ?? '', publicName: shownName(listed) },
      ratings: items,
    };
  }

  async setListing(userId: string, memberId: string, mode: 'named' | 'anonymous') {
    await this.authorize(userId, memberId);
    await withTransaction(this.pool, async (client) => {
      await ensureListed(client, [memberId]);
      await client.query(`UPDATE mod_rankings.listing SET mode = $2, set_by_user_id = $3, updated_at = now() WHERE member_id = $1`, [
        memberId,
        mode,
        userId,
      ]);
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'rankings.listing_changed',
        targetType: 'member',
        targetId: memberId,
        metadata: { mode },
        client,
      });
    });
    const listed = (await loadPeople(this.pool, [memberId])).get(memberId);
    return { memberId, mode, publicName: shownName(listed) };
  }

  /** The guardian, or an adult for their own profile. A minor's own account is told why. */
  private async authorize(userId: string, memberId: string): Promise<{ dateOfBirth: string }> {
    const found = await this.pool.query<{ dateOfBirth: string; accountId: string | null; guardianId: string }>(
      `SELECT to_char(m.date_of_birth, 'YYYY-MM-DD') AS "dateOfBirth", m.account_id AS "accountId",
              h.primary_guardian_account_id AS "guardianId"
       FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id WHERE m.id = $1`,
      [memberId],
    );
    const member = found.rows[0];
    // A minor's account never acts, not even in a household it created itself.
    const own = await this.pool.query<{ dob: string }>(
      `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM core_profiles.members WHERE account_id = $1`,
      [userId],
    );
    const minorCaller = own.rows.some((row) => ageYears(row.dob) < 18);
    const related = member && (member.guardianId === userId || member.accountId === userId);
    // A guardian's say ends when the member is an adult with an account of their own.
    const grownElsewhere = member?.accountId && member.accountId !== userId && ageYears(member.dateOfBirth) >= 18;
    if (!member || !related || grownElsewhere) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    if (minorCaller) throw new ApiException(403, 'GUARDIAN_REQUIRED');
    return member;
  }

  private async limitPublicRead(): Promise<void> {
    await this.limits.hit(`rankings:public:${currentIp()}`, BOARD_READ_LIMIT, 60_000, 'RATE_LIMITED');
  }
}
