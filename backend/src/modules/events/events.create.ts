import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ApiException } from '../../core/kernel/http/api.exception';
import type { ModerationProvider } from '../../ports/moderation-provider';
import type { EventInput } from './events.dto';
import { CLUB_MAX_LEAD_MS, GAME_MAX_LEAD_MS, GAME_MIN_LEAD_MS, HOUR_MS, MAX_EVENT_DAYS } from './events.policy';
import { EVENT_COLUMNS, type EventRow } from './events.rows';

function invalid(category: string): never {
  throw new ApiException(400, 'VALIDATION_FAILED', category);
}

type DivisionInput = EventInput['divisions'][number];

/** Shape rules that hold whenever an event is written. Only clubs charge a fee: players never collect money. */
export function checkShape(input: Pick<EventInput, 'kind' | 'rated' | 'sportId' | 'divisions'>, creator: 'player' | 'club'): void {
  const game = input.kind === 'game';
  if (!game && creator !== 'club') invalid('kind');
  // Tournaments are always rated; a game may be either.
  if (!game && !input.rated) invalid('rated');
  if (input.divisions.length === 0 || (game && input.divisions.length > 1)) invalid('divisions');
  for (const division of input.divisions) checkDivision(division, input.sportId, game, creator);
}

function checkDivision(division: DivisionInput, sportId: string, game: boolean, creator: 'player' | 'club'): void {
  const pair = division.entryUnit === 'pair';
  if (division.feeFen !== 0 && creator !== 'club') invalid('fee');
  if (pair && (game || division.discipline !== 'doubles')) invalid('unit');
  if (sportId === 'fencing' && division.discipline !== 'singles') invalid('discipline');
  if (division.genderRule === 'mixed' && (division.discipline !== 'doubles' || (!pair && division.capacity < 2))) invalid('genderRule');
  if (division.birthDateFrom && division.birthDateTo && division.birthDateFrom > division.birthDateTo) invalid('birthDate');
  if (division.levelMin !== null && division.levelMax !== null && division.levelMin > division.levelMax) invalid('level');
}

export interface EventTimes {
  startsAt: Date;
  endsAt: Date;
  signupOpensAt: Date;
  signupClosesAt: Date;
}

export function checkTimes(times: EventTimes, kind: 'game' | 'tournament', creator: 'player' | 'club', now = new Date()): void {
  const lead = times.startsAt.getTime() - now.getTime();
  const [min, max] = creator === 'player' ? [GAME_MIN_LEAD_MS, GAME_MAX_LEAD_MS] : [0, CLUB_MAX_LEAD_MS];
  if (lead <= min || lead > max) invalid('startsAt');
  const length = times.endsAt.getTime() - times.startsAt.getTime();
  if (length <= 0 || length > MAX_EVENT_DAYS[kind] * 24 * HOUR_MS) invalid('endsAt');
  if (times.signupClosesAt > times.startsAt || times.signupClosesAt <= now || times.signupOpensAt >= times.signupClosesAt) {
    invalid('signupWindow');
  }
}

export function checkEvent(input: EventInput, creator: 'player' | 'club', now = new Date()): EventTimes {
  checkShape(input, creator);
  const startsAt = new Date(input.startsAt);
  const times = {
    startsAt,
    endsAt: new Date(input.endsAt),
    signupOpensAt: input.signupOpensAt ? new Date(input.signupOpensAt) : now,
    signupClosesAt: input.signupClosesAt ? new Date(input.signupClosesAt) : startsAt,
  };
  checkTimes(times, input.kind, creator, now);
  return times;
}

export async function moderate(moderation: ModerationProvider, parts: readonly string[]): Promise<void> {
  const decision = await moderation.checkText({ text: parts.filter((part) => part.length > 0).join('\n') });
  // There is no held-text state for games, so text that needs review is refused like blocked text.
  if (decision.verdict === 'block' || decision.verdict === 'review') throw new ApiException(422, 'CONTENT_REJECTED');
}

/** The venue as the public sees it. Undefined while the venue or its club is not publicly listed. */
export async function publicVenueOf(client: PoolClient, venueId: string) {
  const result = await client.query<{ tenant_id: string; sports: string[]; accepts_player_ranked: boolean }>(
    `SELECT v.tenant_id, v.sports, p.accepts_player_ranked FROM mod_clubs.venue AS v
       JOIN mod_clubs.club_profile AS p ON p.tenant_id = v.tenant_id AND p.status = 'published'
     WHERE v.id = $1 AND v.status = 'published'`,
    [venueId],
  );
  return result.rows[0];
}

export async function insertDivision(
  client: PoolClient,
  owner: { tenantId: string; eventId: string },
  division: DivisionInput & { id?: string },
): Promise<void> {
  await client.query(
    `INSERT INTO mod_events.division
       (id, tenant_id, event_id, name, discipline, gender_rule, entry_unit, birth_date_from, birth_date_to, level_min,
        level_max, capacity, fee_fen)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      division.id ?? randomUUID(),
      owner.tenantId,
      owner.eventId,
      division.name,
      division.discipline,
      division.genderRule,
      division.entryUnit,
      division.birthDateFrom,
      division.birthDateTo,
      division.levelMin,
      division.levelMax,
      division.capacity,
      division.feeFen,
    ],
  );
}

export async function insertEvent(
  client: PoolClient,
  input: EventInput,
  times: EventTimes,
  owner: { tenantId: string; userId: string; creator: 'player' | 'club' },
): Promise<EventRow> {
  const id = randomUUID();
  const inserted = await client.query<EventRow>(
    `INSERT INTO mod_events.event
       (id, tenant_id, venue_id, kind, sport_id, title, description, rated, starts_at, ends_at, signup_opens_at,
        signup_closes_at, refund_cutoff_hours, creator_type, creator_user_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING ${EVENT_COLUMNS}`,
    [
      id,
      owner.tenantId,
      input.venueId,
      input.kind,
      input.sportId,
      input.title,
      input.description,
      input.rated,
      times.startsAt,
      times.endsAt,
      times.signupOpensAt,
      times.signupClosesAt,
      input.refundCutoffHours,
      owner.creator,
      owner.userId,
      owner.creator === 'player' ? 'published' : 'draft',
    ],
  );
  for (const division of input.divisions) await insertDivision(client, { tenantId: owner.tenantId, eventId: id }, division);
  const row = inserted.rows[0];
  if (!row) throw new ApiException(500, 'INTERNAL_ERROR');
  return row;
}
