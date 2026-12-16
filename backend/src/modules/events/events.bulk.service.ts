import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { ageYears } from '../../core/profiles/age';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import type { BulkInput } from './events.dto';
import { invitationPublished, lockDivisions, lockEvent, sexCapReached } from './events.engine';
import { assertNotSignedUp, assertSignupOpen, insertEntry, isPubliclyListed, oneLivePlace, refuse } from './events.entries';
import { idempotent } from './events.idempotency';
import { loadMembers } from './events.members';
import {
  BULK_LIMIT,
  HOUR_MS,
  ADULT_AGE,
  CONSENT_AGE,
  consentRefusal,
  eligibilityRefusal,
  pairRefusal,
  type MemberFacts,
} from './events.policy';
import type { DivisionRow, EventRow } from './events.rows';
import { asTenant, withEventsTransaction } from './events.tx';

type Row = BulkInput['rows'][number];

/** Club bulk signup. It only invites: every player, or their guardian, has to accept for themselves. */
@Injectable()
export class EventsBulkService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  /** The club's own students, from whichever module knows them. */
  async students(actor: TenantContext) {
    const provider = this.extensions.clubRoster();
    if (!provider) return { available: false, items: [] };
    const ids = (await provider.students(actor.tenantId)).map((student) => student.memberId);
    const members = await withEventsTransaction(this.pool, actor.tenantId, (client) => loadMembers(client, ids));
    return {
      available: true,
      items: [...members.values()]
        .filter((member) => member.status !== 'archived')
        .sort((a, b) => a.name.localeCompare(b.name, 'zh') || a.id.localeCompare(b.id))
        .map((member) => ({
          memberId: member.id,
          name: member.name,
          sex: member.sex,
          age: ageYears(member.dateOfBirth),
          consentRequired: ageYears(member.dateOfBirth) < CONSENT_AGE && !member.consented,
        })),
    };
  }

  /** Each row succeeds or fails on its own; one request, one result per row in order. */
  async register(actor: TenantContext, key: string | string[] | undefined, eventId: string, input: BulkInput) {
    if (actor.merchantStatus !== 'verified') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
    await this.limits.hit(`events:bulk:${actor.tenantId}`, BULK_LIMIT, HOUR_MS, 'RATE_LIMITED');
    // Read before the transaction: the provider takes its own connection.
    const provider = this.extensions.clubRoster();
    const students = new Set(((await provider?.students(actor.tenantId)) ?? []).map((student) => student.memberId));
    const operation = { operation: 'manage_bulk', input: { tenantId: actor.tenantId, eventId, ...input } };
    return idempotent(this.pool, actor.userId, key, operation, async (client) => {
      await asTenant(client, actor.tenantId);
      const event = await lockEvent(client, eventId, 'SHARE');
      if (!event) throw new ApiException(404, 'EVENT_NOT_FOUND');
      if (event.creator_type !== 'club') throw new ApiException(409, 'EVENT_NOT_EDITABLE');
      assertSignupOpen(event);
      const listed = await isPubliclyListed(client, eventId);
      await asTenant(client, actor.tenantId);
      if (!listed) throw new ApiException(409, 'SIGNUP_CLOSED');

      const divisionIds = [...new Set(input.rows.map((row) => row.divisionId))];
      const divisions = new Map((await lockDivisions(client, eventId, divisionIds)).map((row) => [row.id, row]));
      // Facts are only read for the club's own students.
      const asked = input.rows.flatMap((row) => [row.memberId, ...(row.partnerMemberId ? [row.partnerMemberId] : [])]);
      const members = await loadMembers(
        client,
        asked.filter((id) => students.has(id)),
      );

      const results = [];
      for (const row of input.rows) {
        await client.query('SAVEPOINT bulk_row');
        try {
          const entryId = await oneLivePlace(() => this.invite(client, event, divisions.get(row.divisionId), row, members));
          await client.query('RELEASE SAVEPOINT bulk_row');
          results.push({ memberId: row.memberId, divisionId: row.divisionId, ok: true, entryId });
        } catch (error) {
          if (!(error instanceof ApiException)) throw error;
          await client.query('ROLLBACK TO SAVEPOINT bulk_row');
          results.push({ memberId: row.memberId, divisionId: row.divisionId, ok: false, code: error.code, category: error.category });
        }
      }
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'events.bulk_invited',
        targetType: 'event',
        targetId: eventId,
        metadata: { rows: results.length, invited: results.filter((result) => result.ok).length },
        client,
      });
      return { results };
    });
  }

  private async invite(
    client: PoolClient,
    event: EventRow,
    division: DivisionRow | undefined,
    row: Row,
    members: Map<string, MemberFacts>,
  ): Promise<string> {
    if (!division) throw new ApiException(404, 'EVENT_NOT_FOUND');
    if ((division.entry_unit === 'pair') !== (row.partnerMemberId !== undefined)) {
      throw new ApiException(422, 'NOT_ELIGIBLE', 'unit');
    }
    if (row.partnerMemberId === row.memberId) throw new ApiException(400, 'VALIDATION_FAILED', 'partner');
    const players = [row.memberId, ...(row.partnerMemberId ? [row.partnerMemberId] : [])].map((id) => {
      const member = members.get(id);
      if (!member) throw new ApiException(422, 'NOT_CLUB_STUDENT');
      refuse(consentRefusal(member));
      refuse(eligibilityRefusal(member, division));
      return member;
    });
    const [first, partner] = players as [MemberFacts, MemberFacts | undefined];
    if (partner) refuse(pairRefusal(first, partner, division));
    const ids = players.map((member) => member.id);
    await assertNotSignedUp(client, division.id, ids);
    // An invitation that was turned down is not sent again (same member, or same pair); the family can still sign up.
    const declined = await client.query(
      `SELECT 1 FROM mod_events.entry AS e JOIN mod_events.entry_player AS p ON p.entry_id = e.id
       WHERE e.division_id = $1 AND e.cancel_reason = 'declined'
       GROUP BY e.id HAVING count(*) FILTER (WHERE p.member_id = ANY($2::uuid[])) = cardinality($2::uuid[])`,
      [division.id, ids],
    );
    if (declined.rows.length > 0) throw new ApiException(409, 'INVITE_DECLINED');
    // The counts move with each row of this transaction, so they are read fresh.
    const room = await client.query<{ taken_count: number }>(`SELECT taken_count FROM mod_events.division WHERE id = $1`, [
      division.id,
    ]);
    if ((room.rows[0]?.taken_count ?? division.capacity) >= division.capacity) throw new ApiException(409, 'EVENT_FULL');
    if (await sexCapReached(client, division, first)) throw new ApiException(409, 'EVENT_FULL', 'sex');

    // The family pays and manages: the adult player themselves, otherwise the guardian.
    const owner = first.accountId && ageYears(first.dateOfBirth) >= ADULT_AGE ? first.accountId : first.guardianId;
    const registrationId = randomUUID();
    await client.query(
      `INSERT INTO mod_events.registration (id, tenant_id, event_id, owner_user_id, source) VALUES ($1, $2, $3, $4, 'club')`,
      [registrationId, event.tenant_id, event.id, owner],
    );
    await client.query(`UPDATE mod_events.division SET taken_count = taken_count + 1 WHERE id = $1`, [division.id]);
    const entryId = await insertEntry(client, {
      event,
      division,
      registrationId,
      status: 'invited',
      queueSeq: null,
      expiresAt: event.signup_closes_at,
      players: players.map((member) => ({ member, consent: 'pending' as const })),
    });
    await invitationPublished(client, this.events, event, { id: entryId, division_id: division.id });
    return entryId;
  }
}
