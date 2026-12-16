import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Public, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { ConsentService, MANDATORY_DOCUMENTS, SENSITIVE_CATEGORIES } from './consent.service';

const publishSchema = z
  .object({
    documentId: z.enum(MANDATORY_DOCUMENTS),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    materialChange: z.boolean(),
    effectiveAt: z.iso.datetime(),
    locales: z.array(z.object({ locale: z.enum(['zh', 'en']), title: z.string().min(1), bodyMd: z.string().min(1) }).strict()).min(1),
  })
  .strict();
const recordsSchema = z
  .object({
    acceptances: z.array(z.object({ documentId: z.string().min(1), version: z.string().min(1), locale: z.enum(['zh', 'en']).optional() }).strict()).min(1),
  })
  .strict();
const guardianSchema = z
  .object({
    childMemberId: z.uuid(),
    childrenPrivacyVersion: z.string().min(1),
    acceptances: z.array(z.object({ documentId: z.string().min(1), version: z.string().min(1) }).strict()).min(1),
  })
  .strict();
const sensitiveSchema = z.object({ category: z.enum(SENSITIVE_CATEGORIES), memberId: z.uuid().nullable().optional() }).strict();
const withdrawSchema = z.object({ category: z.enum(SENSITIVE_CATEGORIES), memberId: z.uuid().nullable().optional() }).strict();

class PublishDto extends createZodDto(publishSchema) {}
class RecordsDto extends createZodDto(recordsSchema) {}
class GuardianDto extends createZodDto(guardianSchema) {}
class SensitiveDto extends createZodDto(sensitiveSchema) {}
class WithdrawDto extends createZodDto(withdrawSchema) {}

@ApiTags('consent')
@Controller('v1/consent')
export class ConsentController {
  constructor(
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @Public()
  @Get('documents/current')
  @ApiOperation({ operationId: 'currentLegalDocuments', summary: 'Latest legal document versions' })
  current() {
    return this.consent.currentDocuments();
  }

  @Public()
  @Get('documents/:documentId/versions/:version')
  @ApiOperation({ operationId: 'getLegalDocumentVersion', summary: 'Legal document metadata and web path' })
  @ApiQuery({ name: 'locale', required: false, schema: { type: 'string', enum: ['zh', 'en'] } })
  version(@Param('documentId') documentId: string, @Param('version') version: string, @Query('locale') locale?: string) {
    return this.consent.documentVersion(documentId, version, locale === 'en' ? 'en' : 'zh');
  }

  @Post('records')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'recordConsent', summary: 'Append consent acceptances' })
  @ApiBody({ schema: openApiSchema(recordsSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ recorded: z.literal(true) })) })
  async records(@CurrentUser() user: AuthenticatedUser, @Body() body: RecordsDto) {
    await this.limits.hit(`consent-records:${user.id}`, 20, 60_000);
    return this.consent.recordAcceptances(user.id, body.acceptances);
  }

  @Get('status')
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'consentStatus', summary: 'Pending material and sensitive consents' })
  status(@CurrentUser() user: AuthenticatedUser) {
    return this.consent.status(user.id);
  }

  @Post('guardian/child')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'grantGuardianChildConsent', summary: 'Record guardian consent for a child under 14' })
  @ApiBody({ schema: openApiSchema(guardianSchema) })
  guardian(@CurrentUser() user: AuthenticatedUser, @Body() body: GuardianDto) {
    return this.consent.grantGuardianChild({
      guardianUserId: user.id,
      childMemberId: body.childMemberId,
      childrenPrivacyVersion: body.childrenPrivacyVersion,
      acceptances: body.acceptances,
    });
  }

  @Post('sensitive')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'grantSensitiveConsent', summary: 'Grant a sensitive-data consent' })
  @ApiBody({ schema: openApiSchema(sensitiveSchema) })
  sensitive(@CurrentUser() user: AuthenticatedUser, @Body() body: SensitiveDto) {
    return this.consent.grantSensitive(user.id, body.category, body.memberId ?? null);
  }

  @Post('withdraw')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'withdrawConsent', summary: 'Withdraw a sensitive-data consent' })
  @ApiBody({ schema: openApiSchema(withdrawSchema) })
  withdraw(@CurrentUser() user: AuthenticatedUser, @Body() body: WithdrawDto) {
    return this.consent.withdraw(user.id, body.category, body.memberId ?? null);
  }

  @Post('dsr/export')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'requestDataExport', summary: 'Request a personal data export' })
  async export(@CurrentUser() user: AuthenticatedUser) {
    await this.limits.hit(`dsr-export:${user.id}`, 3, 24 * 60 * 60 * 1000);
    return this.consent.requestExport(user.id);
  }

  @Post('dsr/deletion')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'requestDataDeletion', summary: 'Request account data deletion' })
  deletion(@CurrentUser() user: AuthenticatedUser) {
    return this.consent.requestDeletion(user.id);
  }

  @Get('dsr/:requestId/artifact')
  @Public()
  @ApiOperation({ operationId: 'downloadDataExport', summary: 'Download a signed data export' })
  @Header('content-type', 'application/zip')
  async artifact(
    @Param('requestId') requestId: string,
    @Query('expires') expires: string,
    @Query('sig') signature: string,
  ): Promise<StreamableFile> {
    const body = await this.consent.downloadArtifact(requestId, expires, signature);
    return new StreamableFile(body, { type: 'application/zip' });
  }

  @Get('dsr/:requestId')
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'getDataRequest', summary: 'Read a data subject request' })
  request(@CurrentUser() user: AuthenticatedUser, @Param('requestId') requestId: string) {
    return this.consent.getRequest(user.id, requestId);
  }

  @Get('members/:memberId/flags')
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'memberConsentFlags', summary: 'Minor and guardian-consent flags' })
  flags(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string) {
    return this.consent.memberFlags(user.id, memberId, user.roles);
  }
}

@ApiTags('consent')
@ApiBearerAuth()
@Roles('super_admin')
@AllowPendingConsent()
@Controller('v1/admin/consent')
export class ConsentAdminController {
  constructor(@Inject(ConsentService) private readonly consent: ConsentService) {}

  @Post('documents')
  @HttpCode(200)
  @ApiOperation({ operationId: 'publishLegalDocument', summary: 'Publish a legal document version' })
  @ApiBody({ schema: openApiSchema(publishSchema) })
  publish(@CurrentUser() user: AuthenticatedUser, @Body() body: PublishDto) {
    return this.consent.publishDocument({ ...body, publishedBy: user.id });
  }
}
