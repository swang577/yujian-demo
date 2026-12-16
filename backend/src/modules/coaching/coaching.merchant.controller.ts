import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { ReasonDto, reasonSchema } from '../scheduling/booking.dto';
import {
  AvailabilityDto,
  availabilitySchema,
  CreateCoachDto,
  createCoachSchema,
  OverrideDto,
  overrideSchema,
  PatchCoachDto,
  patchCoachSchema,
} from './coaching.dto';
import { CoachingService } from './coaching.service';

@ApiTags('coaching')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/coaching')
export class CoachingMerchantController {
  constructor(@Inject(CoachingService) private readonly coaching: CoachingService) {}

  @Post('coaches')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'createCoachProfile', summary: 'Create a coach profile for a coach membership' })
  @ApiBody({ schema: openApiSchema(createCoachSchema) })
  createCoach(@CurrentTenant() actor: TenantContext, @Body() body: CreateCoachDto) {
    return this.coaching.createCoach(actor, body);
  }

  @Patch('coaches/:coachProfileId')
  @MerchantAccess('owner', 'manager', 'coach')
  @ApiOperation({ operationId: 'patchCoachProfile', summary: 'Update a coach profile' })
  @ApiBody({ schema: openApiSchema(patchCoachSchema) })
  patchCoach(@CurrentTenant() actor: TenantContext, @Param('coachProfileId') coachProfileId: string, @Body() body: PatchCoachDto) {
    if (!z.uuid().safeParse(coachProfileId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.patchCoach(actor, coachProfileId, body);
  }

  @Put('coaches/:coachProfileId/availability')
  @MerchantAccess('owner', 'manager', 'coach')
  @ApiOperation({ operationId: 'saveCoachAvailability', summary: 'Upsert the coach resource and weekly availability' })
  @ApiBody({ schema: openApiSchema(availabilitySchema) })
  saveAvailability(
    @CurrentTenant() actor: TenantContext,
    @Param('coachProfileId') coachProfileId: string,
    @Body() body: AvailabilityDto,
  ) {
    if (!z.uuid().safeParse(coachProfileId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.saveAvailability(actor, coachProfileId, body);
  }

  @Get('schedule')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getCoachSchedule', summary: 'List coach schedules visible to the caller' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  schedule(@CurrentTenant() actor: TenantContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.coaching.schedule(actor, from, to);
  }

  @Post('lesson-bookings/:bookingId/check-in/override')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'overrideLessonCheckIn', summary: 'Check in a lesson outside the window with a reason' })
  @ApiBody({ schema: openApiSchema(overrideSchema) })
  override(@CurrentTenant() actor: TenantContext, @Param('bookingId') bookingId: string, @Body() body: OverrideDto) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.overrideCheckIn(actor, bookingId, body.reason);
  }

  @Post('lesson-bookings/:bookingId/waive')
  @HttpCode(200)
  @MerchantAccess('front_desk', 'manager', 'owner')
  @ApiOperation({ operationId: 'waiveLessonForfeit', summary: 'Forgive a late cancel or no-show with a reason' })
  @ApiBody({ schema: openApiSchema(reasonSchema) })
  waive(@CurrentTenant() actor: TenantContext, @Param('bookingId') bookingId: string, @Body() body: ReasonDto) {
    if (!z.uuid().safeParse(bookingId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.coaching.waive(actor, bookingId, body.reason);
  }
}
