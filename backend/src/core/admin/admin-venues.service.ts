import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../config/tokens';
import { assertMainlandPhone } from '../identity/phone';
import { IdentityService } from '../identity/identity.service';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import type { AuthenticatedUser } from '../kernel/auth/decorators';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ExtensionRegistry } from '../kernel/extension-points';
import { ApiException } from '../kernel/http/api.exception';
import { TenancyService } from '../tenancy/tenancy.service';
import type { StaffRole, TenantContext } from '../tenancy/tenancy.types';
import type { AdminCoachDto, AdminStaffDto, AdminVenueDto } from './admin-venues.dto';

/** Platform staff entering a venue, its accounts and its coaches for the venue. */
@Injectable()
export class AdminVenuesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  async listLocations(query: { q?: string; tenantId?: string; cursor?: string; limit?: string }): Promise<{
    items: Record<string, unknown>[];
    nextCursor: string | null;
  }> {
    const limit = query.limit === undefined || query.limit === '' ? 50 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiException(400, 'VALIDATION_FAILED');
    const tenantId = query.tenantId?.trim() || null;
    if (tenantId && !z.uuid().safeParse(tenantId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const q = query.q?.trim() || null;
    if (q && q.length > 80) throw new ApiException(400, 'VALIDATION_FAILED');
    // The cursor is the last location id of the previous page.
    const cursor = query.cursor?.trim() || null;
    if (cursor && !z.uuid().safeParse(cursor).success) throw new ApiException(400, 'VALIDATION_FAILED');
    const rows = await this.pool.query<{
      id: string;
      tenant_id: string;
      venue_name: string;
      status: string;
      name: string;
      address_line: string;
      city_code: string | null;
      district_code: string | null;
      is_primary: boolean;
    }>(
      `SELECT l.id, l.tenant_id, m.display_name AS venue_name, m.status::text AS status, l.name, l.address_line,
              l.city_code, l.district_code, l.is_primary
       FROM core_tenancy.location AS l
       JOIN core_tenancy.merchant AS m ON m.id = l.tenant_id
       WHERE ($1::uuid IS NULL OR l.tenant_id = $1)
         AND ($2::text IS NULL OR position(lower($2) IN lower(m.display_name || ' ' || l.name)) > 0)
         AND ($3::uuid IS NULL OR (m.display_name, l.name, l.id) >
           (SELECT cm.display_name, cl.name, cl.id FROM core_tenancy.location AS cl
              JOIN core_tenancy.merchant AS cm ON cm.id = cl.tenant_id WHERE cl.id = $3))
       ORDER BY m.display_name, l.name, l.id
       LIMIT $4`,
      [tenantId, q, cursor, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        locationId: row.id,
        tenantId: row.tenant_id,
        venueName: row.venue_name,
        venueStatus: row.status,
        name: row.name,
        addressLine: row.address_line,
        cityCode: row.city_code,
        districtCode: row.district_code,
        isPrimary: row.is_primary,
      })),
      nextCursor: rows.rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async createVenue(admin: AuthenticatedUser, input: AdminVenueDto): Promise<Record<string, unknown>> {
    assertMainlandPhone(input.ownerPhone);
    if (input.contactPhone) assertMainlandPhone(input.contactPhone);
    const offline = input.offlineVerificationNote;
    if (offline) {
      // Marking a venue verified without its licence image is kept to super admins.
      if (!admin.roles.includes('super_admin')) throw new ApiException(403, 'FORBIDDEN');
      if (!input.uscc || !input.legalRepresentativeName || !input.contactPhone || !input.bankAccountName) {
        throw new ApiException(400, 'LEGAL_ENTITY_INCOMPLETE');
      }
    }
    const owner = await withTransaction(this.pool, (client) =>
      this.identity.ensureUserByPhone(client, input.ownerPhone, input.ownerName),
    );
    // The duplicate check and the inserts are not one transaction, so a double submit is stopped here.
    const lock = await this.pool.connect();
    const key = `admin-venue:${owner.userId}:${input.displayName}`;
    let locked = false;
    try {
      // Refused rather than queued: a waiter would hold a pool connection the first request needs.
      const taken = await lock.query<{ locked: boolean }>(`SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked`, [key]);
      locked = taken.rows[0]?.locked === true;
      if (!locked) throw new ApiException(409, 'CONFLICT');
      return await this.insertVenue(admin, input, owner.userId);
    } finally {
      if (locked) await lock.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [key]);
      lock.release();
    }
  }

  private async insertVenue(admin: AuthenticatedUser, input: AdminVenueDto, ownerUserId: string): Promise<Record<string, unknown>> {
    const offline = input.offlineVerificationNote;
    const owner = { userId: ownerUserId };
    const existing = await this.pool.query(
      `SELECT 1 FROM core_tenancy.merchant AS t
       JOIN core_tenancy.staff_membership AS m ON m.tenant_id = t.id AND m.user_id = $1 AND m.role = 'owner'
       WHERE t.display_name = $2`,
      [owner.userId, input.displayName],
    );
    if ((existing.rowCount ?? 0) > 0) throw new ApiException(409, 'CONFLICT');

    const legal = await this.tenancy.createLegalEntity(owner.userId, input.legalName);
    const legalEntityId = legal.id as string;
    const patch = {
      uscc: input.uscc,
      legalRepresentativeName: input.legalRepresentativeName,
      contactPhone: input.contactPhone,
      bankAccountName: input.bankAccountName,
    };
    if (Object.values(patch).some((value) => value !== undefined)) {
      await this.tenancy.updateLegalEntity(owner.userId, legalEntityId, patch);
    }
    const merchant = await this.tenancy.createMerchant(owner.userId, {
      type: input.type,
      displayName: input.displayName,
      legalEntityId,
    });
    const actor = await this.actor(admin.id, merchant.id);
    await this.tenancy.addLocation(actor, { ...input.location, isPrimary: true });
    if (offline) await this.tenancy.verifyOffline(merchant.id, admin.id, offline);
    await this.audit.append({
      actorType: 'admin',
      actorId: admin.id,
      action: 'admin.venue_created',
      targetType: 'merchant',
      targetId: merchant.id,
      metadata: { ownerUserId: owner.userId, offlineVerificationNote: offline ?? null },
    });
    return { tenantId: merchant.id, ownerUserId: owner.userId, status: offline ? 'verified' : 'draft' };
  }

  async addStaff(admin: AuthenticatedUser, tenantId: string, input: AdminStaffDto): Promise<Record<string, unknown>> {
    await this.actor(admin.id, tenantId);
    // A second owner gets full control of an existing venue.
    if (input.role === 'owner' && !admin.roles.includes('super_admin')) throw new ApiException(403, 'FORBIDDEN');
    return withTransaction(this.pool, (client) => this.ensureStaff(client, admin.id, tenantId, input.phone, input.displayName, input.role));
  }

  async addCoach(admin: AuthenticatedUser, tenantId: string, input: AdminCoachDto): Promise<Record<string, unknown>> {
    const actor = await this.actor(admin.id, tenantId);
    await this.tenancy.assertOperational(tenantId);
    const provisioner = this.extensions.coachProvisioner();
    if (!provisioner) throw new ApiException(409, 'MODULE_NOT_ENABLED');
    const sport = await this.pool.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [input.sportId]);
    if ((sport.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
    const staff = await withTransaction(this.pool, (client) =>
      this.ensureStaff(client, admin.id, tenantId, input.phone, input.displayName, 'coach'),
    );
    const coach = await provisioner.createCoach(actor, {
      staffMembershipId: staff.membershipId,
      sportId: input.sportId,
      credential: input.credential,
      yearsExperience: input.yearsExperience,
      hourlyRateFen: input.hourlyRateFen,
      districtLabel: input.districtLabel,
    });
    return { ...staff, coachProfileId: coach.id };
  }

  /** The admin acting as the venue's owner. The membership id stays the owner's, the user id is the admin's. */
  private async actor(adminId: string, tenantId: string): Promise<TenantContext> {
    if (!z.uuid().safeParse(tenantId).success) throw new ApiException(404, 'TENANT_NOT_FOUND');
    const rows = await this.pool.query<{ membership_id: string; status: TenantContext['merchantStatus'] }>(
      `SELECT m.id AS membership_id, t.status FROM core_tenancy.merchant AS t
       JOIN core_tenancy.staff_membership AS m ON m.tenant_id = t.id AND m.role = 'owner' AND m.status = 'active'
       WHERE t.id = $1 ORDER BY m.created_at LIMIT 1`,
      [tenantId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'TENANT_NOT_FOUND');
    return { tenantId, userId: adminId, membershipId: row.membership_id, role: 'owner', merchantStatus: row.status };
  }

  private async ensureStaff(
    client: PoolClient,
    adminId: string,
    tenantId: string,
    phone: string,
    displayName: string,
    role: StaffRole,
  ): Promise<{ membershipId: string; userId: string; role: StaffRole; created: boolean }> {
    const { userId } = await this.identity.ensureUserByPhone(client, phone, displayName);
    const found = await client.query<{ id: string; role: StaffRole; status: string }>(
      `SELECT id, role::text AS role, status::text AS status FROM core_tenancy.staff_membership
       WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`,
      [tenantId, userId],
    );
    const current = found.rows[0];
    if (current) {
      // Adding the same person again is harmless; changing a role stays with the venue's staff screen.
      if (current.role !== role || current.status !== 'active') throw new ApiException(409, 'STAFF_ALREADY_MEMBER');
      return { membershipId: current.id, userId, role, created: false };
    }
    const membershipId = randomUUID();
    await client.query(
      `INSERT INTO core_tenancy.staff_membership (id, tenant_id, user_id, role, status) VALUES ($1, $2, $3, $4, 'active')`,
      [membershipId, tenantId, userId, role],
    );
    const occurredAt = new Date().toISOString();
    await this.audit.append({
      actorType: 'admin',
      actorId: adminId,
      action: 'staff.role_changed',
      targetType: 'staff_membership',
      targetId: membershipId,
      metadata: { tenantId, targetUserId: userId, oldRole: null, newRole: role },
      client,
    });
    await this.events.publish('tenant.staff_joined', { tenantId, userId, role, occurredAt }, client);
    if (role === 'coach') {
      await this.events.publish('tenancy.staff_invite_accepted', { userId, tenantId, tenantRole: role, occurredAt }, client);
    }
    return { membershipId, userId, role, created: true };
  }
}
