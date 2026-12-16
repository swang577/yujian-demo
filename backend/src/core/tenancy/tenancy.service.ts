import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { MAPS_CLIENT } from '../../ports/tokens';
import type { MapsClient } from '../../ports/maps-client';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { FieldEncryptionService } from '../consent/field-encryption.service';
import { assertMainlandPhone, maskPhone } from '../identity/phone';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ApiException } from '../kernel/http/api.exception';
import { hmacSha256Hex, sha256Hex } from '../kernel/security/hash';
import { withTenantTransaction } from './tenant-tx';
import {
  canViewCoachSchedule,
  INVITE_TTL_MS,
  isMerchantOperational,
  submitIssue,
  verificationGaps,
  type ChecklistInput,
  type MerchantStatus,
  type MerchantType,
  type StaffRole,
  type TenantContext,
} from './tenancy.types';
import { packUscc, unpackUscc } from './uscc';

interface LegalRow {
  id: string;
  legal_name: string;
  uscc_present: boolean;
  business_license_asset_id: string | null;
  legal_representative_name: string | null;
  contact_phone_e164: string | null;
  bank_account_name: string | null;
}

interface LocationRow {
  id: string;
  name: string;
  address_line: string;
  district_code: string | null;
  city_code: string | null;
  province_code: string | null;
  postal_code: string | null;
  latitude: number;
  longitude: number;
  amap_place_id: string | null;
  is_primary: boolean;
}

interface StaffRow {
  id: string;
  user_id: string;
  role: StaffRole;
  status: 'active' | 'inactive';
}

interface VerificationEvent {
  tenantId: string;
  outcome: 'verified' | 'suspended' | 'rejected';
  adminUserId: string;
  reason?: string;
  occurredAt: string;
}

interface LegalPatch {
  legalName?: string;
  uscc?: string;
  legalRepresentativeName?: string;
  contactPhone?: string;
  bankAccountName?: string;
  businessLicenseAssetId?: string;
}

interface LocationInput {
  name: string;
  addressLine: string;
  cityCode?: string;
  districtCode?: string;
  provinceCode?: string;
  postalCode?: string;
  isPrimary?: boolean;
}

const LEGAL_SQL = `SELECT id, legal_name, (uscc_ciphertext IS NOT NULL) AS uscc_present, business_license_asset_id,
  legal_representative_name, contact_phone_e164, bank_account_name
  FROM core_tenancy.legal_entity`;

@Injectable()
export class TenancyService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(FieldEncryptionService) private readonly encryption: FieldEncryptionService,
    @Inject(MAPS_CLIENT) private readonly maps: MapsClient,
  ) {}

  async onModuleInit(): Promise<void> {
    this.events.subscribe({
      id: 'tenancy.admin-verification',
      moduleId: 'tenancy',
      event: 'admin.tenant_verification_completed',
      handle: async (payload, _event, client) => {
        await this.applyVerification(client as PoolClient, payload as VerificationEvent);
      },
    });
    this.events.subscribe({
      id: 'tenancy.account-deleted',
      moduleId: 'tenancy',
      event: 'identity.account_deleted',
      handle: async (payload, _event, client) => {
        const userId = (payload as { userId?: string }).userId;
        if (!userId) return;
        await this.deactivateUser(client as PoolClient, userId);
      },
    });
    await this.reencryptUscc();
  }

  async createLegalEntity(userId: string, legalName: string): Promise<Record<string, unknown>> {
    const name = requiredText(legalName);
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO core_tenancy.legal_entity (id, legal_name, created_by_user_id) VALUES ($1, $2, $3)`,
      [id, name, userId],
    );
    return this.presentLegal(await this.requireLegal(id));
  }

  async updateLegalEntity(userId: string, legalEntityId: string, patch: LegalPatch): Promise<Record<string, unknown>> {
    await this.assertLegalWriter(userId, legalEntityId);
    const fields: string[] = [];
    const values: unknown[] = [];
    const names: string[] = [];
    const push = (column: string, value: unknown, name: string) => {
      values.push(value);
      fields.push(`${column} = $${values.length}`);
      names.push(name);
    };
    if (patch.legalName !== undefined) push('legal_name', requiredText(patch.legalName), 'legalName');
    if (patch.uscc !== undefined) {
      const blob = this.encryption.encryptBytes(Buffer.from(patch.uscc, 'utf8'), 'uscc');
      values.push(packUscc(blob));
      fields.push(`uscc_ciphertext = $${values.length}`);
      values.push(blob.keyId);
      fields.push(`uscc_key_id = $${values.length}`);
      names.push('uscc');
    }
    if (patch.legalRepresentativeName !== undefined) {
      push('legal_representative_name', requiredText(patch.legalRepresentativeName), 'legalRepresentativeName');
    }
    if (patch.contactPhone !== undefined) push('contact_phone_e164', assertMainlandPhone(patch.contactPhone), 'contactPhone');
    if (patch.bankAccountName !== undefined) push('bank_account_name', requiredText(patch.bankAccountName), 'bankAccountName');
    if (patch.businessLicenseAssetId !== undefined) {
      const ok = await this.licenseOk(patch.businessLicenseAssetId);
      if (!ok) throw new ApiException(400, 'VALIDATION_FAILED');
      push('business_license_asset_id', patch.businessLicenseAssetId, 'businessLicenseAssetId');
    }
    if (fields.length === 0) throw new ApiException(400, 'VALIDATION_FAILED');
    values.push(legalEntityId);
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `UPDATE core_tenancy.legal_entity SET ${fields.join(', ')}, updated_at = now() WHERE id = $${values.length}`,
        values,
      );
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'legal_entity.compliance_updated',
        targetType: 'legal_entity',
        targetId: legalEntityId,
        metadata: { fields: names },
        client,
      });
    });
    return this.presentLegal(await this.requireLegal(legalEntityId));
  }

  async listMerchants(userId: string, legalEntityId: string): Promise<{ merchants: Record<string, unknown>[] }> {
    const entity = await this.pool.query<{ created_by_user_id: string }>(
      `SELECT created_by_user_id FROM core_tenancy.legal_entity WHERE id = $1`,
      [legalEntityId],
    );
    if (!entity.rows[0]) throw new ApiException(404, 'NOT_FOUND');
    const rows = await this.pool.query<{ id: string; type: MerchantType; display_name: string; status: MerchantStatus; role: StaffRole }>(
      `SELECT t.id, t.type, t.display_name, t.status, m.role
       FROM core_tenancy.merchant t
       JOIN core_tenancy.staff_membership m ON m.tenant_id = t.id AND m.user_id = $2 AND m.status = 'active'
       WHERE t.legal_entity_id = $1
       ORDER BY t.created_at`,
      [legalEntityId, userId],
    );
    if (rows.rows.length === 0 && entity.rows[0].created_by_user_id !== userId) throw new ApiException(403, 'FORBIDDEN');
    return {
      merchants: rows.rows.map((row) => ({
        id: row.id,
        type: row.type,
        displayName: row.display_name,
        status: row.status,
        role: row.role,
      })),
    };
  }

  async createMerchant(
    userId: string,
    input: { type: MerchantType; displayName: string; legalEntityId: string },
  ): Promise<{ id: string; type: MerchantType; displayName: string; status: 'draft'; membership: { role: 'owner' } }> {
    const displayName = requiredText(input.displayName);
    await this.assertLegalWriter(userId, input.legalEntityId);
    const tenantId = randomUUID();
    const membershipId = randomUUID();
    const occurredAt = new Date().toISOString();
    await withTenantTransaction(this.pool, tenantId, 'owner', async (client) => {
      await client.query(
        `INSERT INTO core_tenancy.merchant (id, legal_entity_id, type, display_name, status) VALUES ($1, $2, $3, $4, 'draft')`,
        [tenantId, input.legalEntityId, input.type, displayName],
      );
      await client.query(
        `INSERT INTO core_tenancy.staff_membership (id, tenant_id, user_id, role, status) VALUES ($1, $2, $3, 'owner', 'active')`,
        [membershipId, tenantId, userId],
      );
      await this.audit.append({
        actorType: 'user',
        actorId: userId,
        action: 'staff.role_changed',
        targetType: 'staff_membership',
        targetId: membershipId,
        metadata: { tenantId, targetUserId: userId, oldRole: null, newRole: 'owner' },
        client,
      });
      await this.events.publish('tenant.created', { tenantId, type: input.type, createdByUserId: userId, occurredAt }, client);
    });
    return { id: tenantId, type: input.type, displayName, status: 'draft', membership: { role: 'owner' } };
  }

  async updateMerchant(actor: TenantContext, displayName: string): Promise<{ id: string; displayName: string; status: MerchantStatus }> {
    const name = requiredText(displayName);
    if (actor.merchantStatus !== 'draft' && actor.merchantStatus !== 'submitted') {
      throw new ApiException(409, 'TENANT_NOT_EDITABLE');
    }
    return withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
      const updated = await client.query(
        `UPDATE core_tenancy.merchant SET display_name = $2, updated_at = now()
         WHERE id = $1 AND status IN ('draft', 'submitted')`,
        [actor.tenantId, name],
      );
      if ((updated.rowCount ?? 0) === 0) throw new ApiException(409, 'TENANT_NOT_EDITABLE');
      const status = await client.query<{ status: MerchantStatus }>(`SELECT status FROM core_tenancy.merchant WHERE id = $1`, [
        actor.tenantId,
      ]);
      return { id: actor.tenantId, displayName: name, status: status.rows[0]?.status ?? actor.merchantStatus };
    });
  }

  async submit(actor: TenantContext): Promise<{ id: string; status: 'submitted'; submittedAt: string }> {
    const occurredAt = new Date().toISOString();
    return withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
      const merchant = await client.query<{ status: MerchantStatus; legal_entity_id: string }>(
        `SELECT status, legal_entity_id FROM core_tenancy.merchant WHERE id = $1 FOR UPDATE`,
        [actor.tenantId],
      );
      const row = merchant.rows[0];
      if (!row) throw new ApiException(404, 'TENANT_NOT_FOUND');
      if (row.status !== 'draft') throw new ApiException(409, 'TENANT_NOT_EDITABLE');
      const issue = submitIssue(await this.loadChecklist(client, actor.tenantId, row.legal_entity_id));
      if (issue) throw new ApiException(400, issue);
      await client.query(
        `UPDATE core_tenancy.merchant SET status = 'submitted', submitted_at = $2, updated_at = $2 WHERE id = $1`,
        [actor.tenantId, occurredAt],
      );
      await this.events.publish(
        'tenant.onboarding_submitted',
        { tenantId: actor.tenantId, submittedAt: occurredAt, occurredAt },
        client,
      );
      return { id: actor.tenantId, status: 'submitted', submittedAt: occurredAt };
    });
  }

  async addLocation(actor: TenantContext, input: LocationInput): Promise<Record<string, unknown>> {
    if (actor.merchantStatus === 'suspended') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
    const hit = await this.geocode(input.addressLine);
    const id = randomUUID();
    const isPrimary = input.isPrimary === true;
    const location = {
      id,
      name: requiredText(input.name),
      addressLine: requiredText(input.addressLine),
      districtCode: input.districtCode ?? null,
      cityCode: input.cityCode ?? null,
      provinceCode: input.provinceCode ?? null,
      postalCode: input.postalCode ?? null,
      latitude: hit.lat,
      longitude: hit.lng,
      amapPlaceId: hit.placeId ?? null,
      isPrimary,
    };
    try {
      await withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
        if (isPrimary) {
          await client.query(`UPDATE core_tenancy.location SET is_primary = false, updated_at = now() WHERE is_primary`);
        }
        await client.query(
          `INSERT INTO core_tenancy.location
            (id, tenant_id, name, address_line, district_code, city_code, province_code, postal_code, latitude, longitude, amap_place_id, is_primary)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            location.id,
            actor.tenantId,
            location.name,
            location.addressLine,
            location.districtCode,
            location.cityCode,
            location.provinceCode,
            location.postalCode,
            location.latitude,
            location.longitude,
            location.amapPlaceId,
            location.isPrimary,
          ],
        );
      });
    } catch (error) {
      if (pgConstraint(error) === 'location_one_primary_idx') throw new ApiException(409, 'CONFLICT');
      throw error;
    }
    return location;
  }

  async listLocations(actor: TenantContext): Promise<{ locations: Record<string, unknown>[] }> {
    const rows = await withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
      const result = await client.query<LocationRow>(
        `SELECT id, name, address_line, district_code, city_code, province_code, postal_code, latitude, longitude, amap_place_id, is_primary
         FROM core_tenancy.location ORDER BY created_at, id`,
      );
      return result.rows;
    });
    return { locations: rows.map(presentLocation) };
  }

  async listStaff(actor: TenantContext): Promise<{ staff: StaffRowView[] }> {
    const rows = await this.staffRows(actor);
    return { staff: rows.map(presentStaff) };
  }

  async staffMe(actor: TenantContext): Promise<StaffRowView> {
    const rows = await this.staffRows(actor);
    const mine = rows.find((row) => row.user_id === actor.userId);
    if (!mine) throw new ApiException(404, 'NOT_FOUND');
    return presentStaff(mine);
  }

  async invite(actor: TenantContext, phoneInput: string, role: StaffRole): Promise<Record<string, unknown>> {
    if (actor.merchantStatus === 'suspended') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
    // Only an owner hands out ownership: a manager could otherwise promote themself or a second account.
    if (role === 'owner' && actor.role !== 'owner') throw new ApiException(403, 'FORBIDDEN');
    const phone = assertMainlandPhone(phoneInput);
    const inviteeUserId = await this.userIdForPhone(phone);
    if (inviteeUserId) {
      const existing = await this.pool.query(
        `SELECT 1 FROM core_tenancy.staff_membership WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'`,
        [actor.tenantId, inviteeUserId],
      );
      if ((existing.rowCount ?? 0) > 0) throw new ApiException(409, 'STAFF_ALREADY_MEMBER');
    }
    const id = randomUUID();
    const tokenHash = sha256Hex(randomBytes(32).toString('base64url'));
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    const occurredAt = new Date().toISOString();
    const phoneHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone);
    try {
      await withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
        await client.query(
          `DELETE FROM core_tenancy.staff_invitation
           WHERE phone_e164 = $1 AND accepted_at IS NULL AND expires_at <= now()`,
          [phone],
        );
        await client.query(
          `INSERT INTO core_tenancy.staff_invitation
            (id, tenant_id, phone_e164, role, token_hash, expires_at, invitee_user_id, created_by_membership_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, actor.tenantId, phone, role, tokenHash, expiresAt, inviteeUserId, actor.membershipId],
        );
        await this.audit.append({
          actorType: 'user',
          actorId: actor.userId,
          action: 'staff.invited',
          targetType: 'staff_invitation',
          targetId: id,
          metadata: { tenantId: actor.tenantId, role, phoneSuffix: phoneHash.slice(-6) },
          client,
        });
        await this.events.publish(
          'tenant.staff_invited',
          { tenantId: actor.tenantId, phone: maskPhone(phone), role, recipientUserId: inviteeUserId, occurredAt },
          client,
        );
      });
    } catch (error) {
      if (pgConstraint(error) === 'staff_invitation_active_phone_idx') throw new ApiException(409, 'INVITE_ALREADY_PENDING');
      throw error;
    }
    return { id, phone: maskPhone(phone), role, expiresAt, notified: Boolean(inviteeUserId) };
  }

  async acceptInvite(userId: string, invitationId: string): Promise<StaffRowView & { tenantId: string }> {
    const found = await this.pool.query<{
      id: string;
      tenant_id: string;
      phone_e164: string;
      role: StaffRole;
      expires_at: Date;
      accepted_at: Date | null;
      created_by_membership_id: string;
    }>(
      `SELECT id, tenant_id, phone_e164, role, expires_at, accepted_at, created_by_membership_id
       FROM core_tenancy.staff_invitation WHERE id = $1`,
      [invitationId],
    );
    const invite = found.rows[0];
    if (!invite) throw new ApiException(404, 'NOT_FOUND');
    if (invite.accepted_at) throw new ApiException(409, 'INVITE_ALREADY_USED');
    if (new Date(invite.expires_at).getTime() <= Date.now()) throw new ApiException(400, 'INVITE_EXPIRED');
    const phoneHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, invite.phone_e164);
    const matched = await this.pool.query(
      `SELECT 1 FROM core_identity.users WHERE id = $1 AND phone_hash = $2 AND anonymized_at IS NULL`,
      [userId, phoneHash],
    );
    if ((matched.rowCount ?? 0) === 0) throw new ApiException(403, 'FORBIDDEN');
    const membershipId = randomUUID();
    const occurredAt = new Date().toISOString();
    try {
      await withTenantTransaction(this.pool, invite.tenant_id, invite.role, async (client) => {
        const locked = await client.query<{ accepted_at: Date | null; expires_at: Date }>(
          `SELECT accepted_at, expires_at FROM core_tenancy.staff_invitation WHERE id = $1 FOR UPDATE`,
          [invite.id],
        );
        const current = locked.rows[0];
        if (!current) throw new ApiException(404, 'NOT_FOUND');
        if (current.accepted_at) throw new ApiException(409, 'INVITE_ALREADY_USED');
        if (new Date(current.expires_at).getTime() <= Date.now()) throw new ApiException(400, 'INVITE_EXPIRED');
        const member = await client.query(`SELECT 1 FROM core_tenancy.staff_membership WHERE user_id = $1`, [userId]);
        if ((member.rowCount ?? 0) > 0) throw new ApiException(409, 'STAFF_ALREADY_MEMBER');
        // An owner invitation is only as good as its sender: they must still be an active owner.
        if (invite.role === 'owner') {
          const sender = await client.query(
            `SELECT 1 FROM core_tenancy.staff_membership WHERE id = $1 AND role = 'owner' AND status = 'active'`,
            [invite.created_by_membership_id],
          );
          if ((sender.rowCount ?? 0) === 0) throw new ApiException(403, 'FORBIDDEN');
        }
        await client.query(
          `INSERT INTO core_tenancy.staff_membership
            (id, tenant_id, user_id, role, status, invited_by_membership_id)
           VALUES ($1, $2, $3, $4, 'active', $5)`,
          [membershipId, invite.tenant_id, userId, invite.role, invite.created_by_membership_id],
        );
        await client.query(
          `UPDATE core_tenancy.staff_invitation SET accepted_at = $2, accepted_user_id = $3 WHERE id = $1`,
          [invite.id, occurredAt, userId],
        );
        await this.audit.append({
          actorType: 'user',
          actorId: userId,
          action: 'staff.role_changed',
          targetType: 'staff_membership',
          targetId: membershipId,
          metadata: { tenantId: invite.tenant_id, targetUserId: userId, oldRole: null, newRole: invite.role },
          client,
        });
        await this.events.publish(
          'tenant.staff_joined',
          { tenantId: invite.tenant_id, userId, role: invite.role, occurredAt },
          client,
        );
        if (invite.role === 'coach') {
          await this.events.publish(
            'tenancy.staff_invite_accepted',
            { userId, tenantId: invite.tenant_id, tenantRole: invite.role, occurredAt },
            client,
          );
        }
      });
    } catch (error) {
      if (pgConstraint(error) === 'staff_membership_tenant_user_idx') throw new ApiException(409, 'STAFF_ALREADY_MEMBER');
      throw error;
    }
    return { id: membershipId, tenantId: invite.tenant_id, userId, role: invite.role, status: 'active' };
  }

  async updateStaff(
    actor: TenantContext,
    membershipId: string,
    patch: { role?: StaffRole; status?: 'active' | 'inactive' },
  ): Promise<StaffRowView> {
    return withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
      const current = await client.query<StaffRow>(
        `SELECT id, user_id, role, status FROM core_tenancy.staff_membership WHERE id = $1 FOR UPDATE`,
        [membershipId],
      );
      const row = current.rows[0];
      if (!row) throw new ApiException(404, 'NOT_FOUND');
      // A manager runs the other staff, but cannot make an owner or change one.
      if (actor.role !== 'owner' && (row.role === 'owner' || patch.role === 'owner')) throw new ApiException(403, 'FORBIDDEN');
      const nextRole = patch.role ?? row.role;
      const nextStatus = patch.status ?? row.status;
      if (nextRole === row.role && nextStatus === row.status) return presentStaff(row);
      if (row.role === 'owner' && row.status === 'active' && (nextRole !== 'owner' || nextStatus !== 'active')) {
        const owners = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM core_tenancy.staff_membership
           WHERE role = 'owner' AND status = 'active' AND id <> $1`,
          [row.id],
        );
        if ((owners.rows[0]?.n ?? 0) < 1) throw new ApiException(409, 'LAST_OWNER_REQUIRED');
      }
      await client.query(`UPDATE core_tenancy.staff_membership SET role = $2, status = $3, updated_at = now() WHERE id = $1`, [
        row.id,
        nextRole,
        nextStatus,
      ]);
      const occurredAt = new Date().toISOString();
      if (nextRole !== row.role) {
        await this.events.publish(
          'tenant.staff_role_changed',
          { tenantId: actor.tenantId, userId: row.user_id, oldRole: row.role, newRole: nextRole, occurredAt },
          client,
        );
      }
      await this.audit.append({
        actorType: 'user',
        actorId: actor.userId,
        action: 'staff.role_changed',
        targetType: 'staff_membership',
        targetId: row.id,
        metadata: {
          tenantId: actor.tenantId,
          targetUserId: row.user_id,
          oldRole: row.role,
          newRole: nextRole,
          oldStatus: row.status,
          newStatus: nextStatus,
        },
        client,
      });
      return { id: row.id, userId: row.user_id, role: nextRole, status: nextStatus };
    });
  }

  async listMyTenants(userId: string): Promise<{ tenants: Record<string, unknown>[] }> {
    const rows = await this.pool.query<{ id: string; type: MerchantType; display_name: string; status: MerchantStatus; role: StaffRole }>(
      `SELECT t.id, t.type, t.display_name, t.status, m.role
       FROM core_tenancy.staff_membership m
       JOIN core_tenancy.merchant t ON t.id = m.tenant_id
       WHERE m.user_id = $1 AND m.status = 'active'
       ORDER BY m.created_at`,
      [userId],
    );
    return {
      tenants: rows.rows.map((row) => ({
        id: row.id,
        type: row.type,
        displayName: row.display_name,
        status: row.status,
        role: row.role,
      })),
    };
  }

  async resolveMembership(userId: string, tenantId: string): Promise<TenantContext | null> {
    const rows = await this.pool.query<{
      id: string;
      tenant_id: string;
      user_id: string;
      role: StaffRole;
      merchant_status: MerchantStatus;
    }>(
      `SELECT m.id, m.tenant_id, m.user_id, m.role, t.status AS merchant_status
       FROM core_tenancy.staff_membership m
       JOIN core_tenancy.merchant t ON t.id = m.tenant_id
       WHERE m.user_id = $1 AND m.tenant_id = $2 AND m.status = 'active'`,
      [userId, tenantId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      tenantId: row.tenant_id,
      userId: row.user_id,
      membershipId: row.id,
      role: row.role,
      merchantStatus: row.merchant_status,
    };
  }

  async visibleCoachUserIds(actor: TenantContext): Promise<string[]> {
    if (actor.role === 'coach') return [actor.userId];
    return withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
      const rows = await client.query<{ user_id: string }>(
        `SELECT user_id FROM core_tenancy.staff_membership WHERE role = 'coach' AND status = 'active' ORDER BY created_at, user_id`,
      );
      return rows.rows.map((row) => row.user_id);
    });
  }

  async assertCanViewCoachSchedule(actor: TenantContext, coachUserId: string): Promise<void> {
    if (!canViewCoachSchedule(actor.role, actor.userId, coachUserId)) throw new ApiException(403, 'FORBIDDEN');
    if (actor.role === 'coach') return;
    const ids = await this.visibleCoachUserIds(actor);
    if (!ids.includes(coachUserId)) throw new ApiException(403, 'FORBIDDEN');
  }

  async assertOperational(tenantId: string): Promise<void> {
    const rows = await this.pool.query<{ status: MerchantStatus }>(`SELECT status FROM core_tenancy.merchant WHERE id = $1`, [tenantId]);
    const status = rows.rows[0]?.status;
    if (!status) throw new ApiException(404, 'TENANT_NOT_FOUND');
    if (!isMerchantOperational(status)) throw new ApiException(403, 'TENANT_NOT_VERIFIED');
  }

  async applyVerification(client: PoolClient, payload: VerificationEvent): Promise<void> {
    const merchant = await client.query<{ id: string; status: MerchantStatus; legal_entity_id: string }>(
      `SELECT id, status, legal_entity_id FROM core_tenancy.merchant WHERE id = $1 FOR UPDATE`,
      [payload.tenantId],
    );
    const row = merchant.rows[0];
    if (!row) throw new ApiException(404, 'TENANT_NOT_FOUND');
    if (payload.outcome === 'rejected') {
      const reason = payload.reason?.trim() ?? '';
      if (!reason) throw new ApiException(400, 'VALIDATION_FAILED');
      if (row.status === 'submitted') {
        await client.query(
          `UPDATE core_tenancy.merchant SET status = 'draft', submitted_at = NULL, updated_at = now() WHERE id = $1`,
          [row.id],
        );
      }
      await this.audit.append({
        actorType: 'admin',
        actorId: payload.adminUserId,
        action: 'tenant.onboarding_rejected',
        targetType: 'merchant',
        targetId: row.id,
        metadata: { reason },
        client,
      });
      return;
    }
    if (payload.outcome === 'suspended') {
      const reason = payload.reason?.trim() ?? '';
      if (!reason) throw new ApiException(400, 'VALIDATION_FAILED');
      if (row.status !== 'suspended') {
        await client.query(
          `UPDATE core_tenancy.merchant
           SET status = 'suspended', suspended_at = now(), suspension_reason = $2, updated_at = now()
           WHERE id = $1`,
          [row.id, reason],
        );
        await this.events.publish('tenant.suspended', { tenantId: row.id, reason, occurredAt: payload.occurredAt }, client);
      }
      await this.audit.append({
        actorType: 'user',
        actorId: payload.adminUserId,
        action: 'tenant.suspended',
        targetType: 'merchant',
        targetId: row.id,
        metadata: { reason },
        client,
      });
      return;
    }
    const checklist = await this.loadChecklist(client, row.id, row.legal_entity_id);
    if (verificationGaps(checklist).length > 0) throw new ApiException(400, 'VERIFICATION_CHECKLIST_INCOMPLETE');
    if (row.status !== 'verified') {
      await client.query(
        `UPDATE core_tenancy.merchant SET status = 'verified', verified_at = $2, updated_at = now() WHERE id = $1`,
        [row.id, payload.occurredAt],
      );
      await this.events.publish(
        'tenant.verified',
        { tenantId: row.id, verifiedAt: payload.occurredAt, adminUserId: payload.adminUserId, occurredAt: payload.occurredAt },
        client,
      );
    }
    await this.audit.append({
      actorType: 'user',
      actorId: payload.adminUserId,
      action: 'tenant.verified',
      targetType: 'merchant',
      targetId: row.id,
      metadata: {},
      client,
    });
  }

  /** A platform admin vouches for documents checked outside the system, instead of the upload and review flow. */
  async verifyOffline(tenantId: string, adminUserId: string, note: string): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const occurredAt = new Date().toISOString();
      const updated = await client.query(
        `UPDATE core_tenancy.merchant SET status = 'verified', submitted_at = $2, verified_at = $2, updated_at = now()
         WHERE id = $1 AND status = 'draft'`,
        [tenantId, occurredAt],
      );
      if ((updated.rowCount ?? 0) === 0) throw new ApiException(409, 'TENANT_NOT_EDITABLE');
      await this.events.publish('tenant.verified', { tenantId, verifiedAt: occurredAt, adminUserId, occurredAt }, client);
      await this.audit.append({
        actorType: 'admin',
        actorId: adminUserId,
        action: 'tenant.verified_offline',
        targetType: 'merchant',
        targetId: tenantId,
        metadata: { note },
        client,
      });
    });
  }

  async deactivateUser(client: PoolClient, userId: string): Promise<void> {
    const memberships = await client.query<{ id: string; tenant_id: string; role: StaffRole }>(
      `UPDATE core_tenancy.staff_membership SET status = 'inactive', updated_at = now()
       WHERE user_id = $1 AND status = 'active'
       RETURNING id, tenant_id, role`,
      [userId],
    );
    for (const row of memberships.rows) {
      await this.audit.append({
        actorType: 'system',
        actorId: 'identity.account_deleted',
        action: 'staff.role_changed',
        targetType: 'staff_membership',
        targetId: row.id,
        metadata: {
          tenantId: row.tenant_id,
          targetUserId: userId,
          oldRole: row.role,
          newRole: row.role,
          oldStatus: 'active',
          newStatus: 'inactive',
        },
        client,
      });
    }
    await client.query(
      `DELETE FROM core_tenancy.staff_invitation WHERE invitee_user_id = $1 AND accepted_at IS NULL`,
      [userId],
    );
  }

  private async staffRows(actor: TenantContext): Promise<StaffRow[]> {
    return withTenantTransaction(this.pool, actor.tenantId, actor.role, async (client) => {
      const result = await client.query<StaffRow>(
        `SELECT id, user_id, role, status FROM core_tenancy.staff_membership ORDER BY created_at, id`,
      );
      return result.rows;
    });
  }

  private async geocode(address: string): Promise<{ lat: number; lng: number; placeId?: string }> {
    try {
      const hit = await this.maps.geocode({ address });
      if (!hit) throw new ApiException(400, 'GEOCODE_FAILED');
      return hit;
    } catch (error) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(400, 'GEOCODE_FAILED');
    }
  }

  private async assertLegalWriter(userId: string, legalEntityId: string): Promise<void> {
    const entity = await this.pool.query<{ created_by_user_id: string }>(
      `SELECT created_by_user_id FROM core_tenancy.legal_entity WHERE id = $1`,
      [legalEntityId],
    );
    if (!entity.rows[0]) throw new ApiException(404, 'NOT_FOUND');
    if (entity.rows[0].created_by_user_id === userId) return;
    const owner = await this.pool.query(
      `SELECT 1 FROM core_tenancy.staff_membership m
       JOIN core_tenancy.merchant t ON t.id = m.tenant_id
       WHERE t.legal_entity_id = $1 AND m.user_id = $2 AND m.role = 'owner' AND m.status = 'active'
       LIMIT 1`,
      [legalEntityId, userId],
    );
    if ((owner.rowCount ?? 0) === 0) throw new ApiException(403, 'FORBIDDEN');
  }

  private async requireLegal(id: string): Promise<LegalRow> {
    const rows = await this.pool.query<LegalRow>(`${LEGAL_SQL} WHERE id = $1`, [id]);
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'NOT_FOUND');
    return row;
  }

  private presentLegal(row: LegalRow): Record<string, unknown> {
    return {
      id: row.id,
      legalName: row.legal_name,
      usccPresent: row.uscc_present,
      businessLicenseAssetId: row.business_license_asset_id,
      legalRepresentativeName: row.legal_representative_name,
      contactPhone: row.contact_phone_e164 ? maskPhone(row.contact_phone_e164) : null,
      bankAccountName: row.bank_account_name,
    };
  }

  private async loadChecklist(client: Pool | PoolClient, tenantId: string, legalEntityId: string): Promise<ChecklistInput> {
    const legal = await client.query<{
      legal_name: string;
      uscc_present: boolean;
      business_license_asset_id: string | null;
      legal_representative_name: string | null;
      contact_phone_e164: string | null;
      bank_account_name: string | null;
    }>(
      `SELECT legal_name, (uscc_ciphertext IS NOT NULL) AS uscc_present, business_license_asset_id,
              legal_representative_name, contact_phone_e164, bank_account_name
       FROM core_tenancy.legal_entity WHERE id = $1`,
      [legalEntityId],
    );
    const entity = legal.rows[0];
    const primary = await client.query(`SELECT 1 FROM core_tenancy.location WHERE tenant_id = $1 AND is_primary LIMIT 1`, [tenantId]);
    const assetId = entity?.business_license_asset_id ?? null;
    return {
      legalName: entity?.legal_name ?? '',
      usccPresent: Boolean(entity?.uscc_present),
      businessLicenseAssetId: assetId,
      licensePurposeOk: await this.licenseOk(assetId),
      legalRepresentativeName: entity?.legal_representative_name ?? '',
      contactPhone: entity?.contact_phone_e164 ?? '',
      bankAccountName: entity?.bank_account_name ?? '',
      hasPrimaryLocation: (primary.rowCount ?? 0) > 0,
    };
  }

  private async licenseOk(assetId: string | null): Promise<boolean> {
    if (!assetId) return false;
    const rel = await this.pool.query<{ name: string | null }>(`SELECT to_regclass('core_media.asset')::text AS name`);
    if (!rel.rows[0]?.name) return true;
    const asset = await this.pool.query<{ purpose: string }>(
      `SELECT purpose::text AS purpose FROM core_media.asset WHERE id = $1`,
      [assetId],
    );
    return asset.rows[0]?.purpose === 'id_document';
  }

  private async userIdForPhone(phone: string): Promise<string | null> {
    const phoneHash = hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone);
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM core_identity.users WHERE phone_hash = $1 AND anonymized_at IS NULL`,
      [phoneHash],
    );
    return rows.rows[0]?.id ?? null;
  }

  private async reencryptUscc(): Promise<void> {
    const active = this.encryption.activeKeyId();
    const rows = await this.pool.query<{ id: string; uscc_ciphertext: Buffer; uscc_key_id: string }>(
      `SELECT id, uscc_ciphertext, uscc_key_id FROM core_tenancy.legal_entity
       WHERE uscc_key_id IS NOT NULL AND uscc_key_id <> $1`,
      [active],
    );
    for (const row of rows.rows) {
      const plain = this.encryption.decryptBytes(unpackUscc(row.uscc_ciphertext, row.uscc_key_id), 'uscc');
      const next = this.encryption.encryptBytes(plain, 'uscc');
      await this.pool.query(
        `UPDATE core_tenancy.legal_entity SET uscc_ciphertext = $2, uscc_key_id = $3, updated_at = now() WHERE id = $1`,
        [row.id, packUscc(next), next.keyId],
      );
    }
  }
}

interface StaffRowView {
  id: string;
  userId: string;
  role: StaffRole;
  status: 'active' | 'inactive';
}

function presentStaff(row: StaffRow): StaffRowView {
  return { id: row.id, userId: row.user_id, role: row.role, status: row.status };
}

function presentLocation(row: LocationRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    addressLine: row.address_line,
    districtCode: row.district_code,
    cityCode: row.city_code,
    provinceCode: row.province_code,
    postalCode: row.postal_code,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    amapPlaceId: row.amap_place_id,
    isPrimary: row.is_primary,
  };
}

function requiredText(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new ApiException(400, 'VALIDATION_FAILED');
  return trimmed;
}

function pgConstraint(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  if ((error as { code: string }).code !== '23505') return undefined;
  return (error as { constraint?: string }).constraint;
}
