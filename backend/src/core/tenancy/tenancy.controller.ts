import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from './tenancy.guard';
import { TenancyService } from './tenancy.service';
import {
  DAY_MS,
  GEOCODE_PER_HOUR,
  HOUR_MS,
  INVITE_PER_DAY,
  TENANT_CREATE_PER_HOUR,
  type MerchantType,
  type StaffRole,
  type TenantContext,
} from './tenancy.types';

const legalCreateSchema = z.object({ legalName: z.string().min(1).max(120) }).strict();
const legalPatchSchema = z
  .object({
    legalName: z.string().min(1).max(120).optional(),
    uscc: z.string().regex(/^[0-9A-HJ-NPQRTUWXY]{18}$/).optional(),
    legalRepresentativeName: z.string().min(1).max(80).optional(),
    contactPhone: z.string().min(8).max(20).optional(),
    bankAccountName: z.string().min(1).max(80).optional(),
    businessLicenseAssetId: z.uuid().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined));
const merchantCreateSchema = z
  .object({
    type: z.enum(['club', 'venue', 'store', 'organizer']),
    displayName: z.string().min(1).max(80),
    legalEntityId: z.uuid(),
  })
  .strict();
const merchantPatchSchema = z.object({ displayName: z.string().min(1).max(80) }).strict();
const locationSchema = z
  .object({
    name: z.string().min(1).max(80),
    addressLine: z.string().min(1).max(200),
    cityCode: z.string().min(1).max(12).optional(),
    districtCode: z.string().min(1).max(12).optional(),
    provinceCode: z.string().min(1).max(12).optional(),
    postalCode: z.string().min(1).max(12).optional(),
    isPrimary: z.boolean().optional(),
  })
  .strict();
const inviteSchema = z
  .object({
    phone: z.string().min(8).max(20),
    role: z.enum(['owner', 'manager', 'front_desk', 'coach']),
  })
  .strict();
const staffPatchSchema = z
  .object({
    role: z.enum(['owner', 'manager', 'front_desk', 'coach']).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .strict()
  .refine((value) => value.role !== undefined || value.status !== undefined);

class LegalCreateDto extends createZodDto(legalCreateSchema) {}
class LegalPatchDto extends createZodDto(legalPatchSchema) {}
class MerchantCreateDto extends createZodDto(merchantCreateSchema) {}
class MerchantPatchDto extends createZodDto(merchantPatchSchema) {}
class LocationDto extends createZodDto(locationSchema) {}
class InviteDto extends createZodDto(inviteSchema) {}
class StaffPatchDto extends createZodDto(staffPatchSchema) {}

@ApiTags('tenancy')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Controller('v1')
export class TenancyController {
  constructor(
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @Post('legal-entities')
  @ApiOperation({ operationId: 'createLegalEntity', summary: 'Create a legal entity' })
  @ApiBody({ schema: openApiSchema(legalCreateSchema) })
  createLegalEntity(@CurrentUser() user: AuthenticatedUser, @Body() body: LegalCreateDto) {
    return this.tenancy.createLegalEntity(user.id, body.legalName);
  }

  @Patch('legal-entities/:legalEntityId')
  @ApiOperation({ operationId: 'patchLegalEntity', summary: 'Update legal entity compliance fields' })
  @ApiBody({ schema: openApiSchema(legalPatchSchema) })
  patchLegalEntity(@CurrentUser() user: AuthenticatedUser, @Param('legalEntityId') legalEntityId: string, @Body() body: LegalPatchDto) {
    return this.tenancy.updateLegalEntity(user.id, legalEntityId, body);
  }

  @Get('legal-entities/:legalEntityId/merchants')
  @ApiOperation({ operationId: 'listLegalEntityMerchants', summary: 'List merchants that share a legal entity' })
  listLegalEntityMerchants(@CurrentUser() user: AuthenticatedUser, @Param('legalEntityId') legalEntityId: string) {
    return this.tenancy.listMerchants(user.id, legalEntityId);
  }

  @Post('tenants')
  @ApiOperation({ operationId: 'createTenant', summary: 'Create a draft merchant and owner membership' })
  @ApiBody({ schema: openApiSchema(merchantCreateSchema) })
  async createTenant(@CurrentUser() user: AuthenticatedUser, @Body() body: MerchantCreateDto) {
    await this.limits.hit(`tenancy:create:${user.id}`, TENANT_CREATE_PER_HOUR, HOUR_MS, 'RATE_LIMITED');
    return this.tenancy.createMerchant(user.id, {
      type: body.type as MerchantType,
      displayName: body.displayName,
      legalEntityId: body.legalEntityId,
    });
  }

  @Get('me/tenants')
  @ApiOperation({ operationId: 'listMyTenants', summary: 'List merchant memberships for the current user' })
  listMyTenants(@CurrentUser() user: AuthenticatedUser) {
    return this.tenancy.listMyTenants(user.id);
  }

  @Patch('tenants/:tenantId')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'patchTenant', summary: 'Update a merchant display name' })
  @ApiBody({ schema: openApiSchema(merchantPatchSchema) })
  patchTenant(@CurrentTenant() actor: TenantContext, @Body() body: MerchantPatchDto) {
    return this.tenancy.updateMerchant(actor, body.displayName);
  }

  @Post('tenants/:tenantId/onboarding/submit')
  @HttpCode(200)
  @MerchantAccess('owner')
  @ApiOperation({ operationId: 'submitTenantOnboarding', summary: 'Submit merchant onboarding' })
  submit(@CurrentTenant() actor: TenantContext) {
    return this.tenancy.submit(actor);
  }

  @Post('tenants/:tenantId/locations')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'createTenantLocation', summary: 'Add a merchant location' })
  @ApiBody({ schema: openApiSchema(locationSchema) })
  async createLocation(@CurrentTenant() actor: TenantContext, @Body() body: LocationDto) {
    await this.limits.hit(`tenancy:geocode:${actor.tenantId}`, GEOCODE_PER_HOUR, HOUR_MS, 'RATE_LIMITED');
    return this.tenancy.addLocation(actor, body);
  }

  @Get('tenants/:tenantId/locations')
  @MerchantAccess()
  @ApiOperation({ operationId: 'listTenantLocations', summary: 'List locations for a merchant' })
  listLocations(@CurrentTenant() actor: TenantContext) {
    return this.tenancy.listLocations(actor);
  }

  @Get('tenants/:tenantId/staff/me')
  @MerchantAccess()
  @ApiOperation({ operationId: 'getMyStaffMembership', summary: 'Current user membership in the merchant' })
  staffMe(@CurrentTenant() actor: TenantContext) {
    return this.tenancy.staffMe(actor);
  }

  @Get('tenants/:tenantId/staff')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'listTenantStaff', summary: 'List merchant staff' })
  listStaff(@CurrentTenant() actor: TenantContext) {
    return this.tenancy.listStaff(actor);
  }

  @Post('tenants/:tenantId/staff/invitations')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'inviteTenantStaff', summary: 'Invite staff by phone' })
  @ApiBody({ schema: openApiSchema(inviteSchema) })
  async invite(@CurrentTenant() actor: TenantContext, @Body() body: InviteDto) {
    await this.limits.hit(`tenancy:invite:${actor.tenantId}`, INVITE_PER_DAY, DAY_MS, 'RATE_LIMITED');
    return this.tenancy.invite(actor, body.phone, body.role as StaffRole);
  }

  @Patch('tenants/:tenantId/staff/:membershipId')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'patchTenantStaff', summary: 'Change a staff role or deactivate a membership' })
  @ApiBody({ schema: openApiSchema(staffPatchSchema) })
  patchStaff(@CurrentTenant() actor: TenantContext, @Param('membershipId') membershipId: string, @Body() body: StaffPatchDto) {
    return this.tenancy.updateStaff(actor, membershipId, {
      role: body.role as StaffRole | undefined,
      status: body.status,
    });
  }

  @Post('staff-invitations/:invitationId/accept')
  @HttpCode(200)
  @ApiOperation({ operationId: 'acceptStaffInvitation', summary: 'Accept a staff invitation' })
  accept(@CurrentUser() user: AuthenticatedUser, @Param('invitationId') invitationId: string) {
    return this.tenancy.acceptInvite(user.id, invitationId);
  }
}
