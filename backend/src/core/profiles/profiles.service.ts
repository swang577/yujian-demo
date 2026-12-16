import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { FieldEncryptionService } from '../consent/field-encryption.service';
import { ConsentService } from '../consent/consent.service';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import type { AuthenticatedUser } from '../kernel/auth/decorators';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ExtensionRegistry } from '../kernel/extension-points';
import { ApiException } from '../kernel/http/api.exception';
import { SportsService } from '../sports/sports.service';
import { ageYears, parseDob } from './age';
import { allowsDemoSeed, seedDemoProfiles } from './profiles.seed';
import {
  bodyLabel,
  dateOnly,
  maskIdNumber,
  periodOf,
  sportFieldLabel,
  sportMods,
  trimNum,
  type FactSource,
  type Sex,
  type Who,
} from './profiles.format';

const SOURCE_ORDER = ['height', 'weight', 'foot', 'weapon', 'hand', 'grip', 'lvl', 'level', 'style', 'usualTension', 'mainRacket'];

export interface MemberDto {
  id: string;
  householdId: string;
  accountId: string | null;
  name: string;
  who: Who;
  age: number;
  sex: Sex;
  status: 'pending_consent' | 'active' | 'archived';
  dateOfBirth: string;
  sport: string | null;
  body: { h: number | null; wt: number | null; foot: string | null };
  sportProfile: Record<string, unknown> | null;
  mod: [string, string][];
  src: { field: string; label: string; source: FactSource }[];
  hist: {
    height: { period: string; valueCm: number }[];
    weight: { period: string; valueKg: number }[];
    foot: { period: string; valueCm: number }[];
  };
  isMinorUnder14: boolean;
  idNumberMasked?: string;
}

interface MemberRow {
  id: string;
  household_id: string;
  account_id: string | null;
  who: Who;
  display_name: string;
  sex: Sex;
  date_of_birth: Date | string;
  status: 'pending_consent' | 'active' | 'archived';
  id_number_field_id: string | null;
  guardian_id: string;
}

interface BodyInput {
  heightCm?: number;
  weightKg?: number;
  footLengthCm?: number;
  source: FactSource;
}

@Injectable()
export class ProfilesService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(SportsService) private readonly sports: SportsService,
    @Inject(FieldEncryptionService) private readonly encryption: FieldEncryptionService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.extensions.registerProfileSection({
      id: 'profiles',
      sections: async () => [
        { id: 'body', title: '身体数据' },
        { id: 'sport_mod', title: '运动档案' },
        { id: 'coach_access', title: '教练授权' },
      ],
    });
    this.extensions.registerDataExport({
      moduleId: 'profiles',
      exportForUser: (userId) => this.exportForUser(userId),
    });
    this.events.subscribe({
      id: 'profiles.guardian-granted',
      moduleId: 'profiles',
      event: 'consent.guardian_child_granted',
      handle: async (payload, _event, client) => {
        const body = payload as { childMemberId?: string; guardianUserId?: string };
        if (!body.childMemberId || !body.guardianUserId) return;
        await this.activateMember(body.childMemberId, body.guardianUserId, client as unknown as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'profiles.schema-updated',
      moduleId: 'profiles',
      event: 'sports.schema_updated',
      handle: async (payload, _event, client) => {
        const sportId = (payload as { sportId?: string }).sportId;
        if (!sportId) return;
        await this.revalidate(sportId, client as unknown as PoolClient);
      },
    });
    if (allowsDemoSeed(this.env.APP_ENV)) await seedDemoProfiles(this.pool);
  }

  async createHousehold(userId: string, name: string): Promise<{ id: string; name: string }> {
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO core_profiles.households (id, name, primary_guardian_account_id) VALUES ($1, $2, $3)`,
      [id, name.trim(), userId],
    );
    return { id, name: name.trim() };
  }

  async listMine(userId: string): Promise<{ households: { id: string; name: string; members: Record<string, unknown>[] }[] }> {
    const households = await this.pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM core_profiles.households WHERE primary_guardian_account_id = $1 ORDER BY created_at`,
      [userId],
    );
    const result = [];
    for (const household of households.rows) {
      const members = await this.pool.query<MemberRow>(
        `${MEMBER_SQL} WHERE m.household_id = $1 ORDER BY m.created_at`,
        [household.id],
      );
      const cards = [];
      for (const member of members.rows) {
        const view = await this.present(member, { sportIds: null, includeId: false });
        cards.push({
          id: view.id,
          name: view.name,
          who: view.who,
          age: view.age,
          sex: view.sex,
          status: view.status,
          sport: view.sport,
          isMinorUnder14: view.isMinorUnder14,
        });
      }
      result.push({ id: household.id, name: household.name, members: cards });
    }
    return { households: result };
  }

  async createMember(
    userId: string,
    householdId: string,
    input: { who: Who; name: string; sex: Sex; dateOfBirth: string; idNumber?: string },
  ): Promise<MemberDto> {
    const household = await this.ownedHousehold(userId, householdId);
    const dob = parseDob(input.dateOfBirth);
    if (!dob) throw new ApiException(400, 'VALIDATION_FAILED');
    const id = randomUUID();
    const status = await this.initialStatus(input.who, id, dob);
    if (input.idNumber) await this.consent.assertSensitiveConsent(userId, 'id_number');
    try {
      await withTransaction(this.pool, async (client) => {
        await this.assertRoom(client, householdId);
        let fieldId: string | null = null;
        if (input.idNumber) fieldId = await this.storeIdNumber(client, id, input.idNumber, userId);
        await client.query(
          `INSERT INTO core_profiles.members
            (id, household_id, account_id, who, display_name, sex, date_of_birth, status, id_number_field_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [id, householdId, input.who === 'self' ? userId : null, input.who, input.name.trim(), input.sex, dob, status, fieldId],
        );
        await this.events.publish(
          'profiles.member_created',
          {
            memberId: id,
            householdId,
            who: input.who,
            ownerUserId: household.primary_guardian_account_id,
            occurredAt: new Date().toISOString(),
          },
          client,
        );
      });
    } catch (error) {
      if (isMemberLimit(error)) throw new ApiException(409, 'HOUSEHOLD_MEMBER_LIMIT');
      if (isUnique(error)) throw new ApiException(409, 'CONFLICT');
      throw error;
    }
    return this.read(userId, id);
  }

  async read(userId: string, memberId: string, roles: readonly string[] = []): Promise<MemberDto> {
    const loaded = await this.authorize({ id: userId, sessionId: '', roles: [...roles] }, memberId);
    return this.present(loaded.member, { sportIds: loaded.sportIds, includeId: loaded.kind !== 'coach' });
  }

  async patch(
    user: AuthenticatedUser,
    memberId: string,
    input: { name?: string; sex?: Sex; dateOfBirth?: string; idNumber?: string },
  ): Promise<MemberDto> {
    const loaded = await this.authorize(user, memberId);
    if (loaded.kind === 'coach') throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    const dob = input.dateOfBirth === undefined ? null : parseDob(input.dateOfBirth);
    if (input.dateOfBirth !== undefined && !dob) throw new ApiException(400, 'VALIDATION_FAILED');
    if (input.idNumber) await this.consent.assertSensitiveConsent(user.id, 'id_number');
    await withTransaction(this.pool, async (client) => {
      if (input.name !== undefined || input.sex !== undefined || dob) {
        await client.query(
          `UPDATE core_profiles.members
           SET display_name = COALESCE($2, display_name),
               sex = COALESCE($3, sex),
               date_of_birth = COALESCE($4, date_of_birth)
           WHERE id = $1`,
          [memberId, input.name?.trim() ?? null, input.sex ?? null, dob],
        );
      }
      if (input.idNumber) {
        const fieldId = await this.storeIdNumber(client, memberId, input.idNumber, user.id);
        await client.query(`UPDATE core_profiles.members SET id_number_field_id = $2 WHERE id = $1`, [memberId, fieldId]);
      }
    });
    return this.read(user.id, memberId, user.roles);
  }

  async putBody(
    user: AuthenticatedUser,
    memberId: string,
    input: BodyInput,
    query: { sportId?: string; tenantId?: string },
  ): Promise<MemberDto> {
    const member = await this.load(memberId);
    if (!member) throw new ApiException(404, 'NOT_FOUND');
    if (member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    const isOwner = member.guardian_id === user.id || member.account_id === user.id;
    if (input.source === 'coach_measured') {
      if (!query.sportId || !query.tenantId || !zUuid(query.tenantId)) throw new ApiException(403, 'COACH_MEASUREMENT_NOT_ALLOWED');
      const allowed = await this.grantActive(memberId, user.id, query.sportId, query.tenantId);
      if (!allowed) throw new ApiException(403, 'COACH_MEASUREMENT_NOT_ALLOWED');
    } else if (!isOwner) {
      throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    }
    const facts: { fact: 'height' | 'weight' | 'foot'; value: number }[] = [];
    if (input.heightCm !== undefined) facts.push({ fact: 'height', value: input.heightCm });
    if (input.weightKg !== undefined) facts.push({ fact: 'weight', value: input.weightKg });
    if (input.footLengthCm !== undefined) facts.push({ fact: 'foot', value: input.footLengthCm });
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core_profiles.body_facts_current (member_id, height_cm, weight_kg, foot_length_cm, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (member_id) DO UPDATE SET
           height_cm = COALESCE(EXCLUDED.height_cm, core_profiles.body_facts_current.height_cm),
           weight_kg = COALESCE(EXCLUDED.weight_kg, core_profiles.body_facts_current.weight_kg),
           foot_length_cm = COALESCE(EXCLUDED.foot_length_cm, core_profiles.body_facts_current.foot_length_cm),
           updated_at = now()`,
        [memberId, input.heightCm ?? null, input.weightKg ?? null, input.footLengthCm ?? null],
      );
      for (const fact of facts) {
        await client.query(
          `INSERT INTO core_profiles.body_fact_history (member_id, fact, value, source, metadata)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            memberId,
            fact.fact,
            fact.value,
            input.source,
            JSON.stringify(query.sportId ? { sportId: query.sportId, tenantId: query.tenantId ?? null } : {}),
          ],
        );
        await client.query(
          `INSERT INTO core_profiles.profile_field_sources (id, member_id, sport_id, field_key, display_label, source)
           VALUES ($1, $2, NULL, $3, $4, $5)`,
          [randomUUID(), memberId, fact.fact, bodyLabel(fact.fact, fact.value), input.source],
        );
        await this.events.publish(
          'profiles.body_fact_updated',
          { memberId, fact: fact.fact, value: fact.value, source: input.source },
          client,
        );
      }
    });
    return this.read(user.id, memberId, user.roles);
  }

  async putSport(user: AuthenticatedUser, memberId: string, sportId: string, fields: Record<string, unknown>): Promise<MemberDto> {
    const loaded = await this.authorize(user, memberId, sportId);
    if (loaded.kind === 'coach') throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    if (loaded.member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    const checked = await this.sports.assertOpenProfile(sportId, fields);
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core_profiles.sport_profiles (member_id, sport_id, fields, level_label, schema_valid, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, true, now())
         ON CONFLICT (member_id, sport_id) DO UPDATE SET
           fields = EXCLUDED.fields,
           level_label = EXCLUDED.level_label,
           schema_valid = true,
           updated_at = now()`,
        [memberId, sportId, JSON.stringify(fields), checked.levelLabel],
      );
      for (const [key, value] of Object.entries(fields)) {
        const label = sportFieldLabel(sportId, key, value, checked.levelLabel);
        if (!label) continue;
        await client.query(
          `INSERT INTO core_profiles.profile_field_sources (id, member_id, sport_id, field_key, display_label, source)
           VALUES ($1, $2, $3, $4, $5, 'guardian_entered')`,
          [randomUUID(), memberId, sportId, key, label],
        );
      }
      await this.events.publish('profiles.sport_profile_updated', { memberId, sportId }, client);
    });
    return this.read(user.id, memberId, user.roles);
  }

  async readSport(user: AuthenticatedUser, memberId: string, sportId: string): Promise<Record<string, unknown>> {
    const loaded = await this.authorize(user, memberId, sportId);
    if (loaded.kind === 'coach' && loaded.member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    const view = await this.present(loaded.member, { sportIds: [sportId], includeId: loaded.kind !== 'coach' });
    if (!view.sportProfile) throw new ApiException(404, 'NOT_FOUND');
    const stored = await this.pool.query<{ schema_valid: boolean }>(
      `SELECT schema_valid FROM core_profiles.sport_profiles WHERE member_id = $1 AND sport_id = $2`,
      [memberId, sportId],
    );
    return {
      memberId,
      sportId,
      sportProfile: view.sportProfile,
      mod: view.mod,
      src: view.src.filter((item) => item.field !== 'height' && item.field !== 'weight' && item.field !== 'foot'),
      schemaValid: stored.rows[0]?.schema_valid ?? false,
    };
  }

  async createGrant(
    userId: string,
    input: { memberId: string; sportId: string; tenantId: string; coachAccountId: string; expiresAt: string },
  ): Promise<Record<string, unknown>> {
    const loaded = await this.authorize({ id: userId, sessionId: '', roles: [] }, input.memberId);
    if (loaded.kind !== 'guardian') throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    if (loaded.member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    const sport = await this.sports.get(input.sportId);
    if (!sport.open) throw new ApiException(409, 'SPORT_CLOSED');
    const id = randomUUID();
    try {
      await withTransaction(this.pool, async (client) => {
        await client.query(
          `INSERT INTO core_profiles.coach_view_grants
            (id, member_id, guardian_account_id, coach_account_id, sport_id, tenant_id, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, input.memberId, userId, input.coachAccountId, input.sportId, input.tenantId, new Date(input.expiresAt)],
        );
        await this.events.publish(
          'profiles.coach_grant_created',
          {
            grantId: id,
            memberId: input.memberId,
            coachAccountId: input.coachAccountId,
            sportId: input.sportId,
            tenantId: input.tenantId,
            expiresAt: new Date(input.expiresAt).toISOString(),
          },
          client,
        );
        await this.audit.append({
          actorType: 'user',
          actorId: userId,
          action: 'profiles.coach_grant_created',
          targetType: 'coach_view_grant',
          targetId: id,
          metadata: { memberId: input.memberId, sportId: input.sportId },
          client,
        });
      });
    } catch (error) {
      if (isUnique(error)) throw new ApiException(409, 'CONFLICT');
      throw error;
    }
    return this.grantDto(id);
  }

  async revokeGrant(userId: string, grantId: string): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const rows = await client.query<{ guardian_account_id: string; revoked_at: Date | null }>(
        `SELECT guardian_account_id, revoked_at FROM core_profiles.coach_view_grants WHERE id = $1`,
        [grantId],
      );
      const row = rows.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      if (row.guardian_account_id !== userId) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
      if (row.revoked_at) return;
      await client.query(`UPDATE core_profiles.coach_view_grants SET revoked_at = now() WHERE id = $1`, [grantId]);
      await this.events.publish('profiles.coach_grant_revoked', { grantId, occurredAt: new Date().toISOString() }, client);
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'profiles.coach_grant_revoked',
        targetType: 'coach_view_grant',
        targetId: grantId,
        metadata: {},
        client,
      });
    });
  }

  async grantsForCoach(userId: string): Promise<{ grants: Record<string, unknown>[] }> {
    const rows = await this.pool.query<{
      id: string;
      member_id: string;
      sport_id: string;
      tenant_id: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT id, member_id, sport_id, tenant_id, expires_at, revoked_at
       FROM core_profiles.coach_view_grants
       WHERE coach_account_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );
    return {
      grants: rows.rows.map((row) => ({
        id: row.id,
        memberId: row.member_id,
        sportId: row.sport_id,
        tenantId: row.tenant_id,
        expiresAt: new Date(row.expires_at).toISOString(),
        state: grantState(row.expires_at, row.revoked_at),
      })),
    };
  }

  private async activateMember(memberId: string, guardianUserId: string, client: PoolClient): Promise<void> {
    const updated = await client.query(
      `UPDATE core_profiles.members AS m
       SET status = 'active'
       FROM core_profiles.households AS h
       WHERE m.id = $1
         AND m.household_id = h.id
         AND h.primary_guardian_account_id = $2
         AND m.status = 'pending_consent'
       RETURNING m.id`,
      [memberId, guardianUserId],
    );
    if ((updated.rowCount ?? 0) === 0) return;
    await this.events.publish('profiles.member_activated', { memberId, occurredAt: new Date().toISOString() }, client);
  }

  private async revalidate(sportId: string, client: PoolClient): Promise<void> {
    const rows = await client.query<{ member_id: string; fields: Record<string, unknown> }>(
      `SELECT member_id, fields FROM core_profiles.sport_profiles WHERE sport_id = $1`,
      [sportId],
    );
    for (const row of rows.rows) {
      const valid = await this.sports.profileMatches(sportId, row.fields);
      await client.query(
        `UPDATE core_profiles.sport_profiles SET schema_valid = $3 WHERE member_id = $1 AND sport_id = $2`,
        [row.member_id, sportId, valid],
      );
    }
  }

  private async initialStatus(who: Who, memberId: string, dob: string): Promise<'active' | 'pending_consent'> {
    if (who === 'self') return 'active';
    const age = ageYears(dob);
    if (age < 14) {
      try {
        await this.consent.assertChildCreationAllowed({ childMemberId: memberId, ageYears: age });
        return 'active';
      } catch (error) {
        if (error instanceof ApiException && error.code === 'GUARDIAN_CONSENT_REQUIRED') return 'pending_consent';
        throw error;
      }
    }
    return (await this.consent.hasGuardianChildConsent(memberId)) ? 'active' : 'pending_consent';
  }

  private async authorize(
    user: AuthenticatedUser,
    memberId: string,
    sportId?: string,
  ): Promise<{ kind: 'guardian' | 'self' | 'coach'; member: MemberRow; sportIds: string[] | null }> {
    const member = await this.load(memberId);
    if (!member) throw new ApiException(404, 'NOT_FOUND');
    if (member.guardian_id === user.id) return { kind: 'guardian', member, sportIds: null };
    if (member.account_id && member.account_id === user.id) return { kind: 'self', member, sportIds: null };
    const grants = await this.activeGrantSports(user.id, memberId, sportId);
    if (grants.length > 0) {
      if (member.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
      return { kind: 'coach', member, sportIds: grants };
    }
    if (user.roles.includes('coach')) throw new ApiException(403, 'COACH_GRANT_INVALID');
    throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
  }

  private async present(member: MemberRow, options: { sportIds: string[] | null; includeId: boolean }): Promise<MemberDto> {
    const body = await this.pool.query<{ height_cm: string | null; weight_kg: string | null; foot_length_cm: string | null }>(
      `SELECT height_cm, weight_kg, foot_length_cm FROM core_profiles.body_facts_current WHERE member_id = $1`,
      [member.id],
    );
    const current = body.rows[0];
    const history = await this.pool.query<{ fact: string; value: string; recorded_at: Date }>(
      `SELECT fact, value, recorded_at FROM core_profiles.body_fact_history WHERE member_id = $1 ORDER BY recorded_at ASC, id ASC`,
      [member.id],
    );
    const profiles = await this.pool.query<{ sport_id: string; fields: Record<string, unknown>; level_label: string | null }>(
      `SELECT sport_id, fields, level_label FROM core_profiles.sport_profiles WHERE member_id = $1 ORDER BY updated_at DESC`,
      [member.id],
    );
    const chosen = profiles.rows.filter((row) => options.sportIds === null || options.sportIds.includes(row.sport_id));
    const primary = chosen[0] ?? null;
    const sources = await this.pool.query<{ field_key: string; display_label: string; source: FactSource; sport_id: string | null }>(
      `SELECT DISTINCT ON (field_key) field_key, display_label, source, sport_id
       FROM core_profiles.profile_field_sources
       WHERE member_id = $1
       ORDER BY field_key, recorded_at DESC`,
      [member.id],
    );
    const allowedSports = new Set(options.sportIds ?? chosen.map((row) => row.sport_id));
    const src = sources.rows
      .filter((row) => row.sport_id === null || allowedSports.has(row.sport_id) || options.sportIds === null)
      .map((row) => ({ field: row.field_key, label: row.display_label, source: row.source }))
      .sort((left, right) => sourceRank(left.field) - sourceRank(right.field));
    const height = Number(current?.height_cm);
    const weight = Number(current?.weight_kg);
    const foot = Number(current?.foot_length_cm);
    const sportProfile = primary ? { ...primary.fields } : null;
    if (sportProfile && primary?.level_label && sportProfile.lvl === undefined) sportProfile.lvl = primary.level_label;
    const dob = dateOnly(member.date_of_birth);
    const dto: MemberDto = {
      id: member.id,
      householdId: member.household_id,
      accountId: member.account_id,
      name: member.display_name,
      who: member.who,
      age: ageYears(dob),
      sex: member.sex,
      status: member.status,
      dateOfBirth: dob,
      sport: primary?.sport_id ?? null,
      body: {
        h: current?.height_cm == null ? null : height,
        wt: current?.weight_kg == null ? null : weight,
        foot: current?.foot_length_cm == null ? null : `${trimNum(foot)}cm`,
      },
      sportProfile,
      mod: primary ? sportMods(primary.sport_id, primary.fields, primary.level_label) : [],
      src,
      hist: {
        height: history.rows.filter((row) => row.fact === 'height').map((row) => ({ period: periodOf(row.recorded_at), valueCm: Number(row.value) })),
        weight: history.rows.filter((row) => row.fact === 'weight').map((row) => ({ period: periodOf(row.recorded_at), valueKg: Number(row.value) })),
        foot: history.rows.filter((row) => row.fact === 'foot').map((row) => ({ period: periodOf(row.recorded_at), valueCm: Number(row.value) })),
      },
      isMinorUnder14: ageYears(dob) < 14,
    };
    if (options.includeId && member.id_number_field_id) {
      const plain = await this.encryption.readEncryptedField(member.id_number_field_id, 'id_number');
      dto.idNumberMasked = maskIdNumber(plain);
    }
    return dto;
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const members = await this.pool.query<{
      id: string;
      household_id: string;
      display_name: string;
      who: Who;
      sex: Sex;
      date_of_birth: Date | string;
      status: string;
    }>(
      `SELECT m.id, m.household_id, m.display_name, m.who, m.sex, m.date_of_birth, m.status
       FROM core_profiles.members m
       JOIN core_profiles.households h ON h.id = m.household_id
       WHERE h.primary_guardian_account_id = $1 OR m.account_id = $1`,
      [userId],
    );
    return {
      members: members.rows.map((row) => ({
        id: row.id,
        householdId: row.household_id,
        name: row.display_name,
        who: row.who,
        sex: row.sex,
        dateOfBirth: dateOnly(row.date_of_birth),
        status: row.status,
      })),
    };
  }

  private async load(memberId: string): Promise<MemberRow | null> {
    const rows = await this.pool.query<MemberRow>(`${MEMBER_SQL} WHERE m.id = $1`, [memberId]);
    return rows.rows[0] ?? null;
  }

  private async ownedHousehold(userId: string, householdId: string): Promise<{ primary_guardian_account_id: string }> {
    const rows = await this.pool.query<{ primary_guardian_account_id: string }>(
      `SELECT primary_guardian_account_id FROM core_profiles.households WHERE id = $1`,
      [householdId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    if (row.primary_guardian_account_id !== userId) throw new ApiException(403, 'NOT_HOUSEHOLD_GUARDIAN');
    return row;
  }

  private async assertRoom(client: PoolClient, householdId: string): Promise<void> {
    const rows = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM core_profiles.members WHERE household_id = $1 AND status <> 'archived'`,
      [householdId],
    );
    if (Number(rows.rows[0]?.n ?? 0) >= 8) throw new ApiException(409, 'HOUSEHOLD_MEMBER_LIMIT');
  }

  private async storeIdNumber(client: PoolClient, memberId: string, plain: string, actorId: string): Promise<string> {
    const blob = this.encryption.encrypt(plain, 'id_number');
    const id = randomUUID();
    await client.query(
      `INSERT INTO core_consent.encrypted_fields (id, owner_type, owner_id, field_name, ciphertext, key_id, nonce)
       VALUES ($1, 'member', $2, 'id_number', $3, $4, $5)`,
      [id, memberId, blob.ciphertext, blob.keyId, blob.nonce],
    );
    await this.audit.append({
      actorType: 'user',
      actorId,
      action: 'profiles.id_number_written',
      targetType: 'member',
      targetId: memberId,
      metadata: {},
      client,
    });
    return id;
  }

  private async grantActive(memberId: string, coachId: string, sportId: string, tenantId: string): Promise<boolean> {
    const rows = await this.pool.query(
      `SELECT 1 FROM core_profiles.coach_view_grants
       WHERE member_id = $1 AND coach_account_id = $2 AND sport_id = $3 AND tenant_id = $4
         AND revoked_at IS NULL AND expires_at > now()`,
      [memberId, coachId, sportId, tenantId],
    );
    return (rows.rowCount ?? 0) > 0;
  }

  private async activeGrantSports(coachId: string, memberId: string, sportId?: string): Promise<string[]> {
    const rows = await this.pool.query<{ sport_id: string }>(
      `SELECT DISTINCT sport_id FROM core_profiles.coach_view_grants
       WHERE coach_account_id = $1 AND member_id = $2 AND revoked_at IS NULL AND expires_at > now()
         AND ($3::text IS NULL OR sport_id = $3)`,
      [coachId, memberId, sportId ?? null],
    );
    return rows.rows.map((row) => row.sport_id);
  }

  private async grantDto(id: string): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<{
      id: string;
      member_id: string;
      coach_account_id: string;
      sport_id: string;
      tenant_id: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT id, member_id, coach_account_id, sport_id, tenant_id, expires_at, revoked_at
       FROM core_profiles.coach_view_grants WHERE id = $1`,
      [id],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    return {
      id: row.id,
      memberId: row.member_id,
      coachAccountId: row.coach_account_id,
      sportId: row.sport_id,
      tenantId: row.tenant_id,
      expiresAt: new Date(row.expires_at).toISOString(),
      state: grantState(row.expires_at, row.revoked_at),
    };
  }
}

const MEMBER_SQL = `SELECT m.id, m.household_id, m.account_id, m.who, m.display_name, m.sex, m.date_of_birth, m.status,
  m.id_number_field_id, h.primary_guardian_account_id AS guardian_id
  FROM core_profiles.members m
  JOIN core_profiles.households h ON h.id = m.household_id`;

function sourceRank(field: string): number {
  const index = SOURCE_ORDER.indexOf(field);
  return index === -1 ? SOURCE_ORDER.length : index;
}

function grantState(expiresAt: Date, revokedAt: Date | null): 'active' | 'expired' | 'revoked' {
  if (revokedAt) return 'revoked';
  if (new Date(expiresAt).getTime() <= Date.now()) return 'expired';
  return 'active';
}

function zUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505';
}

function isMemberLimit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const coded = error as { code?: string; message?: string };
  return coded.code === '23514' || (coded.message ?? '').includes('HOUSEHOLD_MEMBER_LIMIT');
}
