import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { EnrollSessionDto, EnrollTermDto, QrCheckInDto, enrollSessionSchema, enrollTermSchema, qrCheckInSchema, myEnrollmentListSchema } from './classes.dto';
import { ClassesService } from './classes.service';

@ApiTags('classes')
@Controller('v1/classes')
export class ClassesController {
  constructor(@Inject(ClassesService) private readonly classes: ClassesService) {}

  @Public()
  @Get('tenants/:tenantId/templates')
  @ApiOperation({ operationId: 'listClassTemplates', summary: 'List class templates for a verified tenant' })
  @ApiQuery({ name: 'weapon', required: false, schema: { type: 'string', enum: ['foil', 'epee', 'sabre'] } })
  listTemplates(@Param('tenantId') tenantId: string, @Query('weapon') weapon?: string) {
    return this.classes.listTemplates(tenantId, weapon);
  }

  @Public()
  @Get('sessions')
  @ApiOperation({ operationId: 'listClassSessions', summary: 'List class sessions in a date range' })
  @ApiQuery({ name: 'tenantId', required: true, schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'weapon', required: false, schema: { type: 'string', enum: ['foil', 'epee', 'sabre'] } })
  listSessions(
    @Query('tenantId') tenantId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('weapon') weapon?: string,
  ) {
    return this.classes.listSessions(tenantId ?? '', from, to, weapon);
  }

  @ApiBearerAuth()
  @Get('enrollments')
  @ApiOperation({ operationId: 'listMyClassEnrollments', summary: 'Class places of the members I manage, with leave and make-up status' })
  @ApiQuery({ name: 'scope', required: false, enum: ['upcoming', 'past'] })
  @ApiQuery({ name: 'memberId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(myEnrollmentListSchema) })
  listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope?: string,
    @Query('memberId') memberId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.classes.listMyEnrollments(user.id, { scope, memberId, cursor, limit });
  }

  @ApiBearerAuth()
  @Post('sessions/:sessionId/enrollments')
  @ApiOperation({ operationId: 'createClassEnrollment', summary: 'Enroll a member in one class session' })
  @ApiBody({ schema: openApiSchema(enrollSessionSchema) })
  enroll(@CurrentUser() user: AuthenticatedUser, @Param('sessionId') sessionId: string, @Body() body: EnrollSessionDto) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.enroll(user.id, sessionId, body.memberId);
  }

  @ApiBearerAuth()
  @Post('templates/:templateId/term-enrollments')
  @ApiOperation({ operationId: 'createClassTermEnrollment', summary: 'Enroll a member from an anchor session through the horizon' })
  @ApiBody({ schema: openApiSchema(enrollTermSchema) })
  enrollTerm(@CurrentUser() user: AuthenticatedUser, @Param('templateId') templateId: string, @Body() body: EnrollTermDto) {
    if (!z.uuid().safeParse(templateId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.enrollTerm(user.id, templateId, body);
  }

  @ApiBearerAuth()
  @Get('sessions/:sessionId/check-in-qr')
  @ApiOperation({ operationId: 'getClassCheckInQr', summary: 'Issue a signed session check-in QR payload' })
  @ApiQuery({ name: 'memberId', required: true, schema: { type: 'string', format: 'uuid' } })
  qr(@CurrentUser() user: AuthenticatedUser, @Param('sessionId') sessionId: string, @Query('memberId') memberId?: string) {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.classes.checkInQr(user.id, sessionId, memberId ?? '');
  }

  @ApiBearerAuth()
  @Post('attendance/check-in')
  @HttpCode(200)
  @ApiOperation({ operationId: 'checkInClassWithToken', summary: 'Check in with a signed class QR token' })
  @ApiBody({ schema: openApiSchema(qrCheckInSchema) })
  checkInToken(@Body() body: QrCheckInDto) {
    return this.classes.checkInToken(body.token);
  }
}
