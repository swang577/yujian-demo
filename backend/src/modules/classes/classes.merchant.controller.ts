import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import {
  CancelSessionDto,
  RescheduleSessionDto,
  cancelSessionSchema,
  rescheduleSessionSchema,
  CreateTemplateDto,
  LeaveDto,
  MakeupDto,
  OverrideCheckInDto,
  PatchTemplateDto,
  StaffCheckInDto,
  createTemplateSchema,
  leaveSchema,
  makeupSchema,
  overrideCheckInSchema,
  patchTemplateSchema,
  staffCheckInSchema,
} from './classes.dto';
import { ClassesService } from './classes.service';

@ApiTags('classes')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/classes')
export class ClassesMerchantController {
  constructor(@Inject(ClassesService) private readonly classes: ClassesService) {}

  @Post('templates')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'createClassTemplate', summary: 'Create a class template and expand its RRULE' })
  @ApiBody({ schema: openApiSchema(createTemplateSchema) })
  create(@CurrentTenant() actor: TenantContext, @Body() body: CreateTemplateDto) {
    return this.classes.createTemplate(actor, body);
  }

  @Patch('templates/:templateId')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'patchClassTemplate', summary: 'Change a class template or its RRULE' })
  @ApiBody({ schema: openApiSchema(patchTemplateSchema) })
  patch(@CurrentTenant() actor: TenantContext, @Param('templateId') templateId: string, @Body() body: PatchTemplateDto) {
    if (!z.uuid().safeParse(templateId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.patchTemplate(actor, templateId, body);
  }

  @Post('sessions/:sessionId/cancel')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'cancelClassSession', summary: 'Call off one session and tell everyone enrolled' })
  @ApiBody({ schema: openApiSchema(cancelSessionSchema) })
  cancelSession(@CurrentTenant() actor: TenantContext, @Param('sessionId') sessionId: string, @Body() body: CancelSessionDto) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.cancelSession(actor, sessionId, body.reason);
  }

  @Post('sessions/:sessionId/reschedule')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'rescheduleClassSession', summary: 'Move one session and tell everyone enrolled' })
  @ApiBody({ schema: openApiSchema(rescheduleSessionSchema) })
  reschedule(@CurrentTenant() actor: TenantContext, @Param('sessionId') sessionId: string, @Body() body: RescheduleSessionDto) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.rescheduleSession(actor, sessionId, new Date(body.startsAt), new Date(body.endsAt));
  }

  @Get('sessions/:sessionId/roster')
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getClassSessionRoster', summary: 'Read the roster for a class session' })
  roster(@CurrentTenant() actor: TenantContext, @Param('sessionId') sessionId: string) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.roster(actor, sessionId);
  }

  @Post('sessions/:sessionId/attendance/check-in')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'checkInClassSession', summary: 'Check in an enrolled member during the class window' })
  @ApiBody({ schema: openApiSchema(staffCheckInSchema) })
  checkIn(@CurrentTenant() actor: TenantContext, @Param('sessionId') sessionId: string, @Body() body: StaffCheckInDto) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.staffCheckIn(actor, sessionId, body.memberId);
  }

  @Post('sessions/:sessionId/attendance/check-in/override')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'overrideClassCheckIn', summary: 'Check in outside the window with an audited reason' })
  @ApiBody({ schema: openApiSchema(overrideCheckInSchema) })
  override(@CurrentTenant() actor: TenantContext, @Param('sessionId') sessionId: string, @Body() body: OverrideCheckInDto) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.overrideCheckIn(actor, sessionId, body.memberId, body.reason);
  }

  @Post('sessions/:sessionId/leave')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'recordClassLeave', summary: 'Excuse an enrolled member from one session' })
  @ApiBody({ schema: openApiSchema(leaveSchema) })
  leave(@CurrentTenant() actor: TenantContext, @Param('sessionId') sessionId: string, @Body() body: LeaveDto) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.recordLeave(actor, sessionId, body.memberId, body.reason);
  }

  @Post('leaves/:enrollmentId/make-up')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'arrangeClassMakeup', summary: 'Enroll a member on leave into a make-up session' })
  @ApiBody({ schema: openApiSchema(makeupSchema) })
  makeup(@CurrentTenant() actor: TenantContext, @Param('enrollmentId') enrollmentId: string, @Body() body: MakeupDto) {
    if (!z.uuid().safeParse(enrollmentId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.arrangeMakeup(actor, enrollmentId, body.sessionId);
  }
}
