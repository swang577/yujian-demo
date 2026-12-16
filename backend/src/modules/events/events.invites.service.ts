import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { cancelEntries, confirmationPublished, offerDeadline, offerPublished, lockDivisions, lockEvent, promote } from './events.engine';
import { assertNotSignedUp, assertSignupOpen, isPubliclyListed, oneLivePlace, openTarget, playerAccount, refuse } from './events.entries';
import { idempotent } from './events.idempotency';
import { INVITE_CODE_RE, inviteHash } from './events.invite-code';
import { authorizeEntry, entryPlayers, householdMemberIds, isMinorAccount, loadMembers, type EntryPlayer } from './events.members';
import {
  HOUR_MS,
  INVITE_ATTEMPT_LIMIT,
  SIGNUP_WRITE_LIMIT,
  SIGNUP_WRITE_WINDOW_MS,
  actorRefusal,
  consentRefusal,
  eligibilityRefusal,
  maskName,
  pairRefusal,
  signupState,
  type EntryStatus,
  type MemberFacts,
  type Refusal,
} from './events.policy';
import { placesOf } from './events.queries';
import { DIVISION_COLUMNS, EVENT_COLUMNS, divisionView, type DivisionRow, type EventRow } from './events.rows';
import { asTenant } from './events.tx';

type Key = string | string[] | undefined;

interface InvitedEntry {
  event_id: string;
  division_id: string;
  tenant_id: string;
  entry_id: string;
  fee_fen: number;
  registration_id: string;
  owner_user_id: string;
  status: EntryStatus;
  cancel_reason: string | null;
  expires_at: Date | null;
}

/** Answering invitations, and telling a household who may enter what. */
@Injectable()
export class EventsInvitesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  /** Per division, each member of the caller's household and why they cannot enter, if they cannot. */
  async eligibility(userId: string, eventId: string) {
    return withTransaction(this.pool, async (client) => {
      const listed = await isPubliclyListed(client, eventId);
      if (!listed) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const divisions = await client.query<DivisionRow>(
        `SELECT ${DIVISION_COLUMNS} FROM mod_events.division WHERE event_id = $1 ORDER BY name, id`,
        [eventId],
      );
      const verdicts = await this.householdVerdicts(client, userId, divisions.rows);
      return { divisions: divisions.rows.map((row) => ({ divisionId: row.id, members: verdicts.get(row.id) ?? [] })) };
    });
  }

  /** What a code invites to. Nothing here identifies the inviter beyond a masked name. */
  async preview(userId: string, code: string) {
    await this.limitAttempt(userId, code);
    return withTransaction(this.pool, async (client) => {
      const invite = await this.findInvite(client, code);
      const listed = await isPubliclyListed(client, invite.event_id);
      const found = await client.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM mod_events.event WHERE id = $1`, [invite.event_id]);
      const event = found.rows[0];
      if (!listed || !event) throw new ApiException(410, 'INVITE_INVALID');
      const [division] = (
        await client.query<DivisionRow>(`SELECT ${DIVISION_COLUMNS} FROM mod_events.division WHERE id = $1`, [invite.division_id])
      ).rows;
      if (!division) throw new ApiException(410, 'INVITE_INVALID');
      const inviter = await client.query<{ name: string }>(
        `SELECT m.display_name AS name FROM mod_events.entry_player AS p
           JOIN core_profiles.members AS m ON m.id = p.member_id
         WHERE p.entry_id = $1 AND p.position = 1`,
        [invite.entry_id],
      );
      const places = await placesOf(this.pool, [event.venue_id]);
      const verdicts = await this.householdVerdicts(client, userId, [division]);
      return {
        entryId: invite.entry_id,
        status: invite.status,
        expiresAt: invite.expires_at?.toISOString() ?? null,
        inviter: maskName(inviter.rows[0]?.name ?? ''),
        event: {
          id: event.id,
          title: event.title,
          kind: event.kind,
          sportId: event.sport_id,
          startsAt: event.starts_at.toISOString(),
          endsAt: event.ends_at.toISOString(),
          signupState: signupState(event, new Date()),
          ...places.get(event.venue_id),
        },
        division: divisionView(division, 0),
        members: verdicts.get(division.id) ?? [],
      };
    });
  }

  /** The partner, or their guardian, takes the second place with their own member. The code works once. */
  async acceptCode(userId: string, key: Key, code: string, memberId: string) {
    await this.limitAttempt(userId, code);
    const operation = { operation: 'accept_invite', input: { code: inviteHash(code), memberId } };
    return oneLivePlace(() =>
      idempotent(this.pool, userId, key, operation, async (client) => {
        const first = await this.findInvite(client, code);
        const target = await openTarget(client, first.event_id);
        if (await isMinorAccount(client, userId)) throw new ApiException(403, 'GUARDIAN_REQUIRED');
        await asTenant(client, target.tenant_id);
        const event = await lockEvent(client, first.event_id, 'SHARE');
        if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
        assertSignupOpen(event);
        const [division] = await lockDivisions(client, event.id, [first.division_id]);
        // Read again under the division lock: another accept may have used the code meanwhile.
        const invite = await this.findInvite(client, code);
        if (!division) throw new ApiException(404, 'EVENT_NOT_FOUND');

        const players = await entryPlayers(client, invite.entry_id);
        const pending = players.find((player) => player.consent === 'pending');
        if (!pending) throw new ApiException(410, 'INVITE_INVALID');
        const partners = players.flatMap((player) => (player.member_id ? [player.member_id] : []));
        const members = await loadMembers(client, [memberId, ...partners]);
        const member = members.get(memberId);
        if (!member) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
        refuse(actorRefusal(userId, member));
        this.assertMayPlay(member, division, members, partners);
        await assertNotSignedUp(client, division.id, [member.id]);
        return this.join(client, userId, event, invite, [{ player: pending, member }], players);
      }),
    );
  }

  /** A club invitation: each player, or their guardian, accepts their own place. */
  async acceptEntry(userId: string, key: Key, entryId: string) {
    await this.limitWrite(userId);
    return idempotent(this.pool, userId, key, { operation: 'accept_entry', input: { entryId } }, async (client) => {
      const access = await authorizeEntry(client, userId, entryId);
      const target = await openTarget(client, access.event_id);
      await asTenant(client, target.tenant_id);
      const event = await lockEvent(client, access.event_id, 'SHARE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const [division] = await lockDivisions(client, event.id, [access.division_id]);
      if (!division) throw new ApiException(404, 'EVENT_NOT_FOUND');
      const current = await client.query<InvitedEntry>(
        `SELECT e.id AS entry_id, e.event_id, e.division_id, e.tenant_id, e.status, e.cancel_reason, e.expires_at, e.fee_fen,
                e.registration_id, r.owner_user_id
         FROM mod_events.entry AS e JOIN mod_events.registration AS r ON r.id = e.registration_id WHERE e.id = $1`,
        [entryId],
      );
      const invite = current.rows[0];
      if (!invite) throw new ApiException(404, 'EVENT_NOT_FOUND');
      if (invite.status === 'cancelled') throw lapsed(invite);
      const players = await entryPlayers(client, entryId);
      const own = access.actionable.map((item) => item.id);
      const answers = players.filter((player) => player.consent === 'pending' && own.includes(player.id));
      if (answers.length === 0) {
        if (own.length === 0) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
        return answered(userId, invite, invite.status);
      }
      if (invite.expires_at && invite.expires_at <= new Date()) throw new ApiException(410, 'INVITE_EXPIRED');
      assertSignupOpen(event);
      const partners = players.flatMap((player) => (player.member_id ? [player.member_id] : []));
      const members = await loadMembers(client, partners);
      const joining = answers.map((player) => {
        const member = members.get(player.member_id ?? '');
        if (!member) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
        refuse(actorRefusal(userId, member));
        this.assertMayPlay(member, division, members, partners.filter((id) => id !== member.id));
        return { player, member };
      });
      return this.join(client, userId, event, invite, joining, players);
    });
  }

  async declineEntry(userId: string, key: Key, entryId: string) {
    await this.limitWrite(userId);
    return idempotent(this.pool, userId, key, { operation: 'decline_entry', input: { entryId } }, async (client) => {
      const access = await authorizeEntry(client, userId, entryId);
      await asTenant(client, access.tenant_id);
      const event = await lockEvent(client, access.event_id, 'SHARE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      await lockDivisions(client, event.id, [access.division_id]);
      const current = await client.query<{ status: EntryStatus }>(`SELECT status FROM mod_events.entry WHERE id = $1`, [entryId]);
      const done = { entryId, status: 'cancelled' as const };
      if (current.rows[0]?.status === 'cancelled') return done;
      // Declining answers an invitation addressed to the caller's own member, or turns down an offered place.
      const status = current.rows[0]?.status ?? '';
      const invited = access.actionable.some((player) => player.consent === 'pending') && ['invited', 'waitlisted'].includes(status);
      const offered = status === 'offered' && (access.owner === userId || access.actionable.length > 0);
      if (!invited && !offered) {
        throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      }
      await cancelEntries(client, this.events, event, [entryId], 'declined');
      await promote(client, this.events, event, [access.division_id]);
      return done;
    });
  }

  private assertMayPlay(
    member: MemberFacts,
    division: DivisionRow,
    members: Map<string, MemberFacts>,
    partnerIds: readonly string[],
  ): void {
    refuse(consentRefusal(member));
    refuse(eligibilityRefusal(member, division));
    for (const id of partnerIds) {
      const partner = members.get(id);
      if (partner) refuse(pairRefusal(partner, member, division));
    }
  }

  /** Records the accepted players and confirms the entry once nobody is left to answer. */
  private async join(
    client: PoolClient,
    userId: string,
    event: EventRow,
    invite: InvitedEntry,
    joining: { player: EntryPlayer; member: MemberFacts }[],
    players: readonly EntryPlayer[],
  ) {
    for (const { player, member } of joining) {
      await client.query(
        `UPDATE mod_events.entry_player SET member_id = $2, user_id = $3, consent = 'accepted', invite_hash = NULL WHERE id = $1`,
        [player.id, member.id, playerAccount(member)],
      );
    }
    const open = players.filter((player) => player.consent === 'pending').length - joining.length;
    let status = invite.status;
    if (status === 'invited' && open === 0) {
      // A free place is theirs; a paid one waits for the registrant to pay.
      status = invite.fee_fen > 0 ? 'offered' : 'confirmed';
      const deadline = status === 'offered' ? offerDeadline(event) : null;
      await client.query(
        `UPDATE mod_events.entry SET status = $2::mod_events.entry_status, expires_at = $3, version = version + 1 WHERE id = $1`,
        [invite.entry_id, status, deadline],
      );
      const entry = { id: invite.entry_id, division_id: invite.division_id };
      if (status === 'offered') await offerPublished(client, this.events, event, entry);
      else await confirmationPublished(client, this.events, event, entry);
    }
    return answered(userId, invite, status);
  }

  private async findInvite(client: PoolClient, code: string): Promise<InvitedEntry> {
    const found = await client.query<InvitedEntry>(
      `SELECT e.id AS entry_id, e.event_id, e.division_id, e.tenant_id, e.status, e.cancel_reason, e.expires_at, e.fee_fen,
              e.registration_id, r.owner_user_id
       FROM mod_events.entry_player AS p JOIN mod_events.entry AS e ON e.id = p.entry_id
         JOIN mod_events.registration AS r ON r.id = e.registration_id
       WHERE p.invite_hash = $1`,
      [inviteHash(code)],
    );
    const invite = found.rows[0];
    if (!invite) throw new ApiException(410, 'INVITE_INVALID');
    if (invite.status === 'cancelled') throw lapsed(invite);
    if (invite.expires_at && invite.expires_at <= new Date()) throw new ApiException(410, 'INVITE_EXPIRED');
    return invite;
  }

  private async householdVerdicts(client: PoolClient, userId: string, divisions: readonly DivisionRow[]) {
    const ids = await householdMemberIds(client, userId);
    const members = await loadMembers(client, ids);
    const minor = await isMinorAccount(client, userId);
    const entered = await client.query<{ division_id: string; member_id: string }>(
      `SELECT division_id, member_id FROM mod_events.entry_player
       WHERE division_id = ANY($1::uuid[]) AND member_id = ANY($2::uuid[]) AND active`,
      [divisions.map((division) => division.id), ids],
    );
    const taken = new Set(entered.rows.map((row) => `${row.division_id}:${row.member_id}`));
    return new Map(
      divisions.map((division) => [
        division.id,
        ids.flatMap((id) => {
          const member = members.get(id);
          if (!member) return [];
          const refusal: Refusal | null = minor
            ? { status: 403, code: 'GUARDIAN_REQUIRED' }
            : taken.has(`${division.id}:${id}`)
              ? { status: 409, code: 'ALREADY_SIGNED_UP' }
              : (actorRefusal(userId, member) ?? consentRefusal(member) ?? eligibilityRefusal(member, division));
          return [{ memberId: id, eligible: !refusal, code: refusal?.code ?? null, category: refusal?.category ?? null }];
        }),
      ]),
    );
  }

  private async limitAttempt(userId: string, code: string): Promise<void> {
    await this.limits.hit(`events:invite:${userId}`, INVITE_ATTEMPT_LIMIT, HOUR_MS, 'RATE_LIMITED');
    if (!INVITE_CODE_RE.test(code)) throw new ApiException(410, 'INVITE_INVALID');
  }

  private async limitWrite(userId: string): Promise<void> {
    await this.limits.hit(`events:signup:${userId}`, SIGNUP_WRITE_LIMIT, SIGNUP_WRITE_WINDOW_MS, 'RATE_LIMITED');
  }
}

/** `paymentRequired` tells the registrant to create the order for `registrationId`. */
function answered(userId: string, invite: InvitedEntry, status: EntryStatus) {
  const own = invite.owner_user_id === userId;
  return {
    entryId: invite.entry_id,
    status,
    paymentRequired: own && status === 'offered',
    ...(own && status === 'offered' ? { registrationId: invite.registration_id } : {}),
  };
}

/** Why a cancelled invitation can no longer be answered. */
function lapsed(invite: { cancel_reason: string | null }): ApiException {
  const expired = invite.cancel_reason === 'INVITE_EXPIRED' || invite.cancel_reason === 'SIGNUP_CLOSED';
  return new ApiException(410, expired ? 'INVITE_EXPIRED' : 'INVITE_INVALID');
}
