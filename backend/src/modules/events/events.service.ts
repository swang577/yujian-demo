import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { currentIp } from '../../core/kernel/http/request-context';
import { shanghaiDay } from '../../core/kernel/security/hash';
import type { FieldEncryptionPort } from '../../ports/field-encryption';
import type { ModerationProvider } from '../../ports/moderation-provider';
import { FIELD_ENCRYPTION, MODERATION_PROVIDER } from '../../ports/tokens';
import { checkEvent, insertEvent, moderate, publicVenueOf } from './events.create';
import type { EventInput, EventQuery, RegisterInput, ReportInput } from './events.dto';
import {
  cancelEntries,
  cancelEvent,
  confirmationPublished,
  holdDeadline,
  inviteDeadline,
  lockDivisions,
  lockEvent,
  promote,
  sexCapReached,
} from './events.engine';
import { PUBLIC_HOST_JOIN, assertNotSignedUp, assertSignupOpen, insertEntry, oneLivePlace, openTarget, refuse } from './events.entries';
import { idempotent } from './events.idempotency';
import { inviteHash, newInviteCode, openCode, sealCode, type SealedCode } from './events.invite-code';
import { authorizeEntry, isMinorAccount, loadMembers, ownAges } from './events.members';
import {
  ADULT_AGE,
  MAX_NEW_GAMES_PER_DAY,
  MAX_UPCOMING_GAMES,
  PUBLIC_READ_LIMIT,
  PUBLIC_READ_WINDOW_MS,
  REPORT_LIMIT,
  REPORT_WINDOW_MS,
  SIGNUP_WRITE_LIMIT,
  SIGNUP_WRITE_WINDOW_MS,
  actorRefusal,
  consentRefusal,
  decodeEventCursor,
  eligibilityRefusal,
  encodeEventCursor,
  maskName,
  pairRefusal,
  refundable,
  signupState,
  type EntryStatus,
  type MemberFacts,
} from './events.policy';
import { DIVISION_COLUMNS, EVENT_COLUMNS, divisionView, eventView, type DivisionRow, type EventRow } from './events.rows';
import { asPublic, asService, asTenant, withPublicEventsTransaction } from './events.tx';
import { myEntries, myHostedGames, placesOf, waitlistCounts } from './events.queries';
import { EventsSettlement } from './events.settlement';

type PublicEventRow = Omit<EventRow, 'creator_user_id' | 'cancel_reason' | 'schedule_changed_at'>;

const PUBLIC_EVENT_COLUMNS = `e.id, e.tenant_id, e.venue_id, e.kind, e.sport_id, e.title, e.description, e.rated, e.starts_at,
  e.ends_at, e.signup_opens_at, e.signup_closes_at, e.refund_cutoff_hours, e.creator_type, e.status, e.hidden, e.version`;


@Injectable()
export class EventsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
    @Inject(FIELD_ENCRYPTION) private readonly encryption: FieldEncryptionPort,
    @Inject(EventsSettlement) private readonly settlement: EventsSettlement,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  // ---- Reads -----------------------------------------------------------------------------------

  async list(query: EventQuery) {
    await this.limitPublicRead();
    const cursor = query.cursor ? decodeEventCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');
    return withPublicEventsTransaction(this.pool, async (client) => {
      const params: unknown[] = [];
      const bind = (value: unknown) => `$${params.push(value)}`;
      // Without `from` only upcoming events are listed; with it, finished ones are part of the calendar too.
      const where = [query.from ? `e.status IN ('published', 'completed')` : `e.status = 'published'`, `e.kind::text = ${bind(query.kind)}`];
      if (query.sport) where.push(`e.sport_id = ${bind(query.sport)}`);
      if (query.clubId) where.push(`e.tenant_id = ${bind(query.clubId)}`);
      if (query.venueId) where.push(`e.venue_id = ${bind(query.venueId)}`);
      if (query.cityCode) where.push(`v.city_code = ${bind(query.cityCode)}`);
      if (query.districtCode) where.push(`v.district_code = ${bind(query.districtCode)}`);
      if (query.rated) where.push(`e.rated = ${bind(query.rated === 'true')}`);
      where.push(
        query.from ? `e.starts_at >= (${bind(query.from)}::date)::timestamp AT TIME ZONE 'Asia/Shanghai'` : `e.starts_at > now()`,
      );
      if (query.to) where.push(`e.starts_at < (${bind(query.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai'`);
      const division = ['d.event_id = e.id'];
      if (query.discipline) division.push(`d.discipline = ${bind(query.discipline)}`);
      if (query.genderRule) division.push(`d.gender_rule = ${bind(query.genderRule)}`);
      if (query.level) {
        const level = bind(query.level);
        division.push(`(d.level_min IS NULL OR d.level_min <= ${level}) AND (d.level_max IS NULL OR d.level_max >= ${level})`);
      }
      where.push(`EXISTS (SELECT 1 FROM mod_events.division AS d WHERE ${division.join(' AND ')})`);
      if (cursor) where.push(`(e.starts_at, e.id) > (${bind(cursor.startsAt)}::timestamptz, ${bind(cursor.id)}::uuid)`);
      const found = await client.query<PublicEventRow & { club_name: string; venue_name: string; city_code: string; district_code: string }>(
        `SELECT ${PUBLIC_EVENT_COLUMNS}, p.display_name AS club_name, v.name AS venue_name, v.city_code, v.district_code
         FROM mod_events.event AS e ${PUBLIC_HOST_JOIN}
         WHERE ${where.join(' AND ')}
         ORDER BY e.starts_at, e.id
         LIMIT ${bind(query.limit + 1)}`,
        params,
      );
      const page = found.rows.slice(0, query.limit);
      const divisions = await client.query<DivisionRow>(
        `SELECT ${DIVISION_COLUMNS} FROM mod_events.division WHERE event_id = ANY($1::uuid[])`,
        [page.map((row) => row.id)],
      );
      const last = page.at(-1);
      const now = new Date();
      return {
        items: page.map((row) => {
          const own = divisions.rows.filter((item) => item.event_id === row.id);
          const mins = own.flatMap((item) => (item.level_min === null ? [] : [item.level_min]));
          const maxes = own.flatMap((item) => (item.level_max === null ? [] : [item.level_max]));
          return {
            id: row.id,
            kind: row.kind,
            sportId: row.sport_id,
            title: row.title,
            startsAt: row.starts_at.toISOString(),
            endsAt: row.ends_at.toISOString(),
            rated: row.rated,
            creatorType: row.creator_type,
            club: { tenantId: row.tenant_id, name: row.club_name },
            venue: { id: row.venue_id, name: row.venue_name, cityCode: row.city_code, districtCode: row.district_code },
            signupState: signupState(row, now),
            disciplines: [...new Set(own.map((item) => item.discipline))],
            levelMin: mins.length ? Math.min(...mins) : null,
            levelMax: maxes.length ? Math.max(...maxes) : null,
            capacity: own.reduce((sum, item) => sum + item.capacity, 0),
            takenCount: own.reduce((sum, item) => sum + item.taken_count, 0),
            minFeeFen: own.length ? Math.min(...own.map((item) => item.fee_fen)) : 0,
          };
        }),
        nextCursor:
          found.rows.length > query.limit && last ? encodeEventCursor({ startsAt: last.starts_at.toISOString(), id: last.id }) : null,
      };
    });
  }

  /** Anyone sees counts. Signed-in entrants also see masked names; entrants and the host keep access after unlisting. */
  async detail(eventId: string, userId: string | null) {
    await this.limitPublicRead();
    const listed = await withPublicEventsTransaction(this.pool, async (client) => {
      const result = await client.query(`SELECT 1 FROM mod_events.event AS e ${PUBLIC_HOST_JOIN} WHERE e.id = $1`, [eventId]);
      return result.rows.length > 0;
    });
    const found = await this.pool.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1`, [eventId]);
    const event = found.rows[0];
    if (!event || event.hidden) throw new ApiException(404, 'EVENT_NOT_FOUND');
    const mine = userId ? await myEntries(this.pool, userId, { eventId }) : [];
    const isHost = userId !== null && event.creator_type === 'player' && event.creator_user_id === userId;
    if (!listed && !isHost && mine.length === 0) throw new ApiException(404, 'EVENT_NOT_FOUND');

    const divisions = await this.pool.query<DivisionRow>(
      `SELECT ${DIVISION_COLUMNS} FROM mod_events.division WHERE event_id = $1 ORDER BY name, id`,
      [eventId],
    );
    const waiting = await waitlistCounts(this.pool, eventId);
    const places = await placesOf(this.pool, [event.venue_id]);
    // An invitation nobody has accepted yet does not show who else is in.
    const isEntrant = mine.some((entry) => entry.status !== 'cancelled' && !entry.canAccept);
    return {
      ...eventView(event),
      signupState: listed ? signupState(event, new Date()) : ('closed' as const),
      ...places.get(event.venue_id),
      divisions: divisions.rows.map((row) => divisionView(row, waiting.get(row.id) ?? 0)),
      isHost,
      myEntries: mine.map((entry) => ({
        entryId: entry.entryId,
        divisionId: entry.divisionId,
        memberId: entry.memberId,
        status: entry.status,
        queuePosition: entry.queuePosition,
        canAccept: entry.canAccept,
        registrationId: entry.registrationId,
        feeFen: entry.feeFen,
        refundStatus: entry.refundStatus,
        paymentDue: entry.paymentDue,
        orderId: entry.orderId,
        expiresAt: entry.expiresAt,
        canCancel: entry.canCancel,
        refundOnCancel: entry.refundOnCancel,
      })),
      ...(isEntrant ? { participants: await this.maskedParticipants(eventId) } : {}),
    };
  }

  private async maskedParticipants(eventId: string) {
    const rows = await this.pool.query<{ division_id: string; names: string[] }>(
      `SELECT e.division_id, array_agg(m.display_name ORDER BY p.position) AS names FROM mod_events.entry AS e
         JOIN mod_events.entry_player AS p ON p.entry_id = e.id AND p.active
         JOIN core_profiles.members AS m ON m.id = p.member_id
       WHERE e.event_id = $1 AND e.status = 'confirmed'
       GROUP BY e.id
       ORDER BY e.created_at, e.id`,
      [eventId],
    );
    return rows.rows.map((row) => {
      const [name, partnerName] = row.names.map(maskName);
      return { divisionId: row.division_id, name, ...(partnerName ? { partnerName } : {}) };
    });
  }

  async mine(userId: string, state: 'upcoming' | 'past') {
    return {
      items: await myEntries(this.pool, userId, { state }),
      hosted: await myHostedGames(this.pool, userId, state),
    };
  }

  // ---- Writes ----------------------------------------------------------------------------------

  async createGame(userId: string, key: string | string[] | undefined, input: EventInput) {
    await moderate(this.moderation, [input.title, input.description]);
    return idempotent(this.pool, userId, key, { operation: 'create_game', input }, async (client) => {
      await this.assertAdultWithPhone(client, userId);
      const times = checkEvent(input, 'player');
      await asPublic(client);
      const venue = await publicVenueOf(client, input.venueId);
      await asService(client);
      if (!venue) throw new ApiException(404, 'VENUE_NOT_FOUND');
      // Only the host club's staff record results, so the club has to want player-run ranked games.
      if (input.rated && !venue.accepts_player_ranked) throw new ApiException(422, 'HOST_NOT_ACCEPTING_RANKED');
      if (!venue.sports.includes(input.sportId)) throw new ApiException(400, 'VALIDATION_FAILED', 'sport');
      // One creator at a time, so parallel requests cannot pass the limits together. The counts span clubs.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`events:games:${userId}`]);
      const counts = await client.query<{ upcoming: number; today: number }>(
        `SELECT count(*) FILTER (WHERE status = 'published' AND starts_at > now())::int AS upcoming,
                count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Shanghai')::date = $2::date)::int AS today
         FROM mod_events.event WHERE creator_user_id = $1 AND creator_type = 'player'`,
        [userId, shanghaiDay()],
      );
      const used = counts.rows[0];
      if (!used || used.upcoming >= MAX_UPCOMING_GAMES || used.today >= MAX_NEW_GAMES_PER_DAY) {
        throw new ApiException(429, 'GAME_LIMIT_REACHED');
      }
      await asTenant(client, venue.tenant_id);
      const event = await insertEvent(client, input, times, { tenantId: venue.tenant_id, userId, creator: 'player' });
      await this.events.publish(
        'events.event_published',
        { eventId: event.id, tenantId: event.tenant_id, occurredAt: new Date().toISOString() },
        client,
      );
      await this.record(client, userId, 'events.event_published', 'event', event.id);
      return { ...eventView(event), isHost: true };
    });
  }

  async cancelOwnGame(userId: string, key: string | string[] | undefined, eventId: string, reason: string) {
    const result = await idempotent(this.pool, userId, key, { operation: 'cancel_game', input: { eventId, reason } }, async (client) => {
      const found = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1`, [eventId]);
      const owned = found.rows[0];
      if (!owned || owned.creator_type !== 'player' || owned.creator_user_id !== userId) {
        throw new ApiException(404, 'EVENT_NOT_FOUND');
      }
      await asTenant(client, owned.tenant_id);
      const event = await lockEvent(client, eventId, 'UPDATE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      if (event.status === 'completed' || (event.status === 'published' && event.ends_at <= new Date())) {
        throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      }
      if (event.status !== 'cancelled') {
        // Cancelling would hide the results and leave them uncorrectable. The club's staff can still cancel.
        if (await this.extensions.eventResults()?.hasResults(eventId)) throw new ApiException(409, 'EVENT_HAS_RESULTS');
        await cancelEvent(client, this.events, event, reason);
        await this.record(client, userId, 'events.event_cancelled', 'event', eventId, { reason });
      }
      return { id: eventId, status: 'cancelled' as const };
    });
    await this.settlement.run(eventId);
    return result;
  }

  async register(userId: string, key: string | string[] | undefined, eventId: string, input: RegisterInput) {
    await this.limitSignupWrite(userId);
    const chosen = input.entries.flatMap((entry) => [
      `${entry.divisionId}:${entry.memberId}`,
      ...(entry.partner && 'memberId' in entry.partner ? [`${entry.divisionId}:${entry.partner.memberId}`] : []),
    ]);
    if (new Set(chosen).size !== chosen.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const result = await oneLivePlace(() =>
      idempotent(this.pool, userId, key, { operation: 'register', input: { eventId, ...input } }, (client) =>
        this.registerWithin(client, userId, eventId, input),
      ),
    );
    return {
      ...result,
      invites: result.invites.map(({ sealed, ...invite }) => ({ ...invite, code: openCode(this.encryption, sealed) })),
    };
  }

  /** All or nothing: any refusal rolls back every entry of the request. */
  private async registerWithin(client: PoolClient, userId: string, eventId: string, input: RegisterInput) {
    const target = await openTarget(client, eventId);
    if (await isMinorAccount(client, userId)) throw new ApiException(403, 'GUARDIAN_REQUIRED');

    await asTenant(client, target.tenant_id);
    const event = await lockEvent(client, eventId, 'SHARE');
    if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
    assertSignupOpen(event);

    const divisionIds = [...new Set(input.entries.map((entry) => entry.divisionId))];
    const divisions = new Map((await lockDivisions(client, eventId, divisionIds)).map((row) => [row.id, row]));
    if (divisions.size !== divisionIds.length) throw new ApiException(404, 'EVENT_NOT_FOUND');
    const members = await loadMembers(
      client,
      input.entries.flatMap((entry) => [
        entry.memberId,
        ...(entry.partner && 'memberId' in entry.partner ? [entry.partner.memberId] : []),
      ]),
    );
    const own = (memberId: string, division: DivisionRow): MemberFacts => {
      const member = members.get(memberId);
      // An unknown member id looks the same as someone else's.
      if (!member) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
      refuse(actorRefusal(userId, member));
      refuse(consentRefusal(member));
      refuse(eligibilityRefusal(member, division));
      return member;
    };

    const chosen = input.entries.map((entry) => {
      const division = divisions.get(entry.divisionId);
      if (!division) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const member = own(entry.memberId, division);
      if ((division.entry_unit === 'pair') !== (entry.partner !== undefined)) throw new ApiException(422, 'NOT_ELIGIBLE', 'unit');
      let partner: MemberFacts | null = null;
      if (entry.partner && 'memberId' in entry.partner) {
        if (entry.partner.memberId === entry.memberId) throw new ApiException(400, 'VALIDATION_FAILED', 'partner');
        partner = own(entry.partner.memberId, division);
        refuse(pairRefusal(member, partner, division));
      }
      return { member, partner, invite: entry.partner !== undefined && 'invite' in entry.partner, division };
    });
    const players = chosen.flatMap((item) => (item.partner ? [item.member, item.partner] : [item.member]));
    const invited = chosen.some((item) => item.invite);
    const source = invited ? 'partner' : players.every((member) => member.accountId === userId) ? 'self' : 'household';
    const registrationId = randomUUID();
    await client.query(
      `INSERT INTO mod_events.registration (id, tenant_id, event_id, owner_user_id, source) VALUES ($1, $2, $3, $4, $5)`,
      [registrationId, event.tenant_id, eventId, userId, source],
    );

    const results = [];
    let totalFen = 0;
    const holdUntil = holdDeadline();
    const invites: { entryId: string; sealed: SealedCode; expiresAt: string | null }[] = [];
    for (const { member, partner, invite, division } of chosen) {
      await assertNotSignedUp(client, division.id, [member.id, ...(partner ? [partner.id] : [])]);
      const full = division.taken_count >= division.capacity;
      const sexFull = !full && (await sexCapReached(client, division, member));
      let status: EntryStatus = invite ? 'invited' : division.fee_fen > 0 ? 'pending_payment' : 'confirmed';
      let queueSeq: string | null = null;
      if (full || sexFull) {
        if (input.onFull === 'fail') throw new ApiException(409, 'EVENT_FULL', sexFull ? 'sex' : undefined);
        status = 'waitlisted';
        const next = await client.query<{ waitlist_seq: string }>(
          `UPDATE mod_events.division SET waitlist_seq = waitlist_seq + 1 WHERE id = $1 RETURNING waitlist_seq`,
          [division.id],
        );
        queueSeq = next.rows[0]?.waitlist_seq ?? null;
      } else {
        await client.query(`UPDATE mod_events.division SET taken_count = taken_count + 1 WHERE id = $1`, [division.id]);
        division.taken_count += 1;
      }
      const expiresAt = status === 'invited' ? inviteDeadline(event) : status === 'pending_payment' ? holdUntil : null;
      if (status === 'pending_payment') totalFen += division.fee_fen;
      const code = invite ? newInviteCode() : null;
      const entryId = await insertEntry(client, {
        event,
        division,
        registrationId,
        status,
        queueSeq,
        expiresAt,
        players: [
          { member, consent: 'accepted' },
          ...(partner ? [{ member: partner, consent: 'accepted' as const }] : []),
          ...(code ? [{ member: null, consent: 'pending' as const, inviteHash: inviteHash(code) }] : []),
        ],
      });
      if (code) invites.push({ entryId, sealed: sealCode(this.encryption, code), expiresAt: expiresAt?.toISOString() ?? null });
      if (status === 'confirmed') await confirmationPublished(client, this.events, event, { id: entryId, division_id: division.id });
      const position = queueSeq
        ? await client.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM mod_events.entry WHERE division_id = $1 AND status = 'waitlisted' AND queue_seq <= $2`,
            [division.id, queueSeq],
          )
        : null;
      results.push({
        id: entryId,
        divisionId: division.id,
        memberId: member.id,
        partnerMemberId: partner?.id ?? null,
        status,
        queuePosition: position?.rows[0]?.n ?? null,
        feeFen: division.fee_fen,
      });
    }
    return {
      registrationId,
      entries: results,
      totalFen,
      paymentRequired: totalFen > 0,
      holdExpiresAt: totalFen > 0 ? holdUntil.toISOString() : null,
      invites,
    };
  }

  /** The registrant, or whoever may act for either player, gives the unit up. */
  async cancelEntry(userId: string, key: string | string[] | undefined, entryId: string, acknowledgeNoRefund = false) {
    await this.limitSignupWrite(userId);
    const operation = { operation: 'cancel_entry', input: { entryId, acknowledgeNoRefund } };
    let eventId = '';
    const result = await idempotent(this.pool, userId, key, operation, async (client) => {
      const access = await authorizeEntry(client, userId, entryId);
      await asTenant(client, access.tenant_id);
      const event = await lockEvent(client, access.event_id, 'SHARE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      eventId = event.id;
      await lockDivisions(client, event.id, [access.division_id]);
      const current = await client.query<{
        status: EntryStatus;
        fee_fen: number;
        paid: boolean;
        refund_status: string;
        created_at: Date;
      }>(
        `SELECT status, fee_fen, paid_at IS NOT NULL AS paid, refund_status, created_at FROM mod_events.entry WHERE id = $1`,
        [entryId],
      );
      const entry = current.rows[0];
      const done = { entryId, status: 'cancelled' as const, refundFen: 0 };
      // A repeat reports what the first cancel owed.
      if (entry?.status === 'cancelled') {
        return { ...done, refundFen: entry.refund_status === 'none' ? 0 : entry.fee_fen };
      }
      if (event.status !== 'published' || new Date() >= event.starts_at) throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      const partnerLeft = access.owner !== userId && access.players.length > 1;
      const paid = entry?.status === 'confirmed' && entry.paid && entry.fee_fen > 0;
      const owed = entry !== undefined && paid && refundable(event, entry.created_at);
      // Giving a paid place up without a refund forfeits the payer's money, so only the payer may.
      if (paid && !owed && access.owner !== userId) throw new ApiException(403, 'PAYER_ONLY_AFTER_CUTOFF');
      if (paid && !owed && !acknowledgeNoRefund) throw new ApiException(409, 'REFUND_ACK_REQUIRED');
      const reason = partnerLeft ? 'partner_withdrew' : 'cancelled_by_entrant';
      await cancelEntries(client, this.events, event, [entryId], reason, { refund: owed });
      await promote(client, this.events, event, [access.division_id]);
      return { ...done, refundFen: owed ? entry.fee_fen : 0 };
    });
    if (eventId) await this.settlement.run(eventId);
    return result;
  }

  async report(userId: string, eventId: string, input: ReportInput) {
    await this.limits.hit(`events:report:${userId}`, REPORT_LIMIT, REPORT_WINDOW_MS, 'RATE_LIMITED');
    if (input.note) {
      const decision = await this.moderation.checkText({ text: input.note });
      if (decision.verdict === 'block') throw new ApiException(422, 'CONTENT_REJECTED');
    }
    const event = await this.detail(eventId, userId);
    const found = await this.pool.query<{ tenant_id: string }>(`SELECT tenant_id FROM mod_events.event WHERE id = $1`, [event.id]);
    const tenantId = found.rows[0]?.tenant_id;
    if (!tenantId) throw new ApiException(404, 'EVENT_NOT_FOUND');
    await this.pool.query(
      `INSERT INTO mod_events.report (id, tenant_id, event_id, reporter_user_id, reason, note)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (event_id, reporter_user_id) DO NOTHING`,
      [randomUUID(), tenantId, eventId, userId, input.reason, input.note],
    );
    const stored = await this.pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM mod_events.report WHERE event_id = $1 AND reporter_user_id = $2`,
      [eventId, userId],
    );
    return stored.rows[0];
  }

  // ---- Internals -------------------------------------------------------------------------------

  private async assertAdultWithPhone(client: PoolClient, userId: string): Promise<void> {
    const user = await client.query<{ status: string }>(
      `SELECT real_name_status::text AS status FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    if (user.rows[0]?.status !== 'phone_verified') throw new ApiException(403, 'PHONE_VERIFICATION_REQUIRED');
    const ages = await ownAges(client, userId);
    // Without an own profile the age is unknown, which does not count as adult.
    if (ages.length === 0) throw new ApiException(403, 'GUARDIAN_REQUIRED', 'age_unknown');
    if (ages.some((age) => age < ADULT_AGE)) throw new ApiException(403, 'GUARDIAN_REQUIRED');
  }

  private async limitPublicRead(): Promise<void> {
    await this.limits.hit(`events:public:${currentIp()}`, PUBLIC_READ_LIMIT, PUBLIC_READ_WINDOW_MS, 'RATE_LIMITED');
  }

  private async limitSignupWrite(userId: string): Promise<void> {
    await this.limits.hit(`events:signup:${userId}`, SIGNUP_WRITE_LIMIT, SIGNUP_WRITE_WINDOW_MS, 'RATE_LIMITED');
  }

  private async record(
    client: PoolClient,
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.append({ actorType: 'user', actorId, action, targetType, targetId, metadata, client });
  }
}
