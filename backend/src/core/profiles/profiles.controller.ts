import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, type AuthenticatedUser } from '../kernel/auth/decorators';
import { ApiException } from '../kernel/http/api.exception';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { ProfilesService } from './profiles.service';
import type { Sex, Who } from './profiles.format';

const householdSchema = z.object({ name: z.string().min(1).max(80) }).strict();
const memberSchema = z
  .object({
    who: z.enum(['self', 'child']).optional(),
    relationship: z.enum(['self', 'child']).optional(),
    name: z.string().min(1).max(80),
    sex: z.enum(['male', 'female', 'unspecified']),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    idNumber: z.string().min(4).max(32).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.who || value.relationship))
  .refine((value) => !value.who || !value.relationship || value.who === value.relationship);
const patchSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    sex: z.enum(['male', 'female', 'unspecified']).optional(),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    idNumber: z.string().min(4).max(32).optional(),
  })
  .strict();
const bodySchema = z
  .object({
    heightCm: z.number().finite().positive().optional(),
    weightKg: z.number().finite().positive().optional(),
    footLengthCm: z.number().finite().positive().optional(),
    source: z.enum(['store_measured', 'guardian_entered', 'device_sync', 'coach_measured', 'booking_history']),
  })
  .strict()
  .refine((value) => value.heightCm !== undefined || value.weightKg !== undefined || value.footLengthCm !== undefined);
const sportSchema = z.record(z.string(), z.unknown());
const grantSchema = z
  .object({
    memberId: z.uuid(),
    sportId: z.string().min(1),
    tenantId: z.uuid(),
    coachAccountId: z.uuid(),
    expiresAt: z.iso.datetime(),
  })
  .strict();

class HouseholdDto extends createZodDto(householdSchema) {}
class MemberDto extends createZodDto(memberSchema) {}
class PatchDto extends createZodDto(patchSchema) {}
class BodyDto extends createZodDto(bodySchema) {}
class SportDto extends createZodDto(sportSchema) {}
class GrantDto extends createZodDto(grantSchema) {}

@ApiTags('profiles')
@ApiBearerAuth()
@Controller('v1/profiles')
export class ProfilesController {
  constructor(
    @Inject(ProfilesService) private readonly profiles: ProfilesService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @Post('households')
  @HttpCode(200)
  @ApiOperation({ operationId: 'createHousehold', summary: 'Create a household' })
  @ApiBody({ schema: openApiSchema(householdSchema) })
  async createHousehold(@CurrentUser() user: AuthenticatedUser, @Body() body: HouseholdDto) {
    await this.limits.hit(`profile-household:${user.id}`, 60, 60 * 60 * 1000);
    return this.profiles.createHousehold(user.id, body.name);
  }

  @Get('households/mine')
  @ApiOperation({ operationId: 'listMyHouseholds', summary: 'Households and members for the guardian' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.profiles.listMine(user.id);
  }

  @Post('households/:id/members')
  @HttpCode(200)
  @ApiOperation({ operationId: 'createMember', summary: 'Add a self or child member' })
  @ApiBody({ schema: openApiSchema(memberSchema) })
  async createMember(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() body: MemberDto) {
    await this.limits.hit(`profile-household:${id}`, 60, 60 * 60 * 1000);
    const who = (body.who ?? body.relationship) as Who | undefined;
    if (!who) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.profiles.createMember(user.id, id, {
      who,
      name: body.name,
      sex: body.sex as Sex,
      dateOfBirth: body.dateOfBirth,
      idNumber: body.idNumber,
    });
  }

  @Get('members/:memberId')
  @ApiOperation({ operationId: 'getMember', summary: 'Member profile for a guardian, the member, or a granted coach' })
  getMember(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string) {
    return this.profiles.read(user.id, memberId, user.roles);
  }

  @Patch('members/:memberId')
  @ApiOperation({ operationId: 'patchMember', summary: 'Update a member' })
  @ApiBody({ schema: openApiSchema(patchSchema) })
  async patch(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string, @Body() body: PatchDto) {
    await this.limits.hit(`profile:${memberId}`, 60, 60 * 60 * 1000);
    return this.profiles.patch(user, memberId, body);
  }

  @Put('members/:memberId/body')
  @ApiOperation({ operationId: 'putMemberBody', summary: 'Record height, weight, or foot length' })
  @ApiBody({ schema: openApiSchema(bodySchema) })
  @ApiQuery({ name: 'sportId', required: false })
  @ApiQuery({ name: 'tenantId', required: false })
  async putBody(
    @CurrentUser() user: AuthenticatedUser,
    @Param('memberId') memberId: string,
    @Body() body: BodyDto,
    @Query('sportId') sportId?: string,
    @Query('tenantId') tenantId?: string,
  ) {
    await this.limits.hit(`profile:${memberId}`, 60, 60 * 60 * 1000);
    return this.profiles.putBody(user, memberId, body, { sportId, tenantId });
  }

  @Put('members/:memberId/sports/:sportId')
  @ApiOperation({ operationId: 'putSportProfile', summary: 'Save a sport profile validated by the sports schema' })
  @ApiBody({ schema: openApiSchema(sportSchema) })
  async putSport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('memberId') memberId: string,
    @Param('sportId') sportId: string,
    @Body() body: SportDto,
  ) {
    await this.limits.hit(`profile:${memberId}`, 60, 60 * 60 * 1000);
    return this.profiles.putSport(user, memberId, sportId, body);
  }

  @Get('members/:memberId/sports/:sportId')
  @ApiOperation({ operationId: 'getSportProfile', summary: 'Read a sport profile' })
  getSport(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string, @Param('sportId') sportId: string) {
    return this.profiles.readSport(user, memberId, sportId);
  }

  @Post('grants')
  @HttpCode(200)
  @ApiOperation({ operationId: 'createCoachGrant', summary: 'Grant a coach access to one member, sport, and tenant' })
  @ApiBody({ schema: openApiSchema(grantSchema) })
  async grant(@CurrentUser() user: AuthenticatedUser, @Body() body: GrantDto) {
    await this.limits.hit(`profile:${body.memberId}`, 60, 60 * 60 * 1000);
    return this.profiles.createGrant(user.id, body);
  }

  @Delete('grants/:grantId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'revokeCoachGrant', summary: 'Revoke a coach grant' })
  @ApiNoContentResponse()
  async revoke(@CurrentUser() user: AuthenticatedUser, @Param('grantId') grantId: string): Promise<void> {
    await this.profiles.revokeGrant(user.id, grantId);
  }

  @Get('grants/mine-as-coach')
  @ApiOperation({ operationId: 'listCoachGrants', summary: 'Grants addressed to the current coach' })
  coachGrants(@CurrentUser() user: AuthenticatedUser) {
    return this.profiles.grantsForCoach(user.id);
  }
}
