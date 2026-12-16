import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { EventBus } from '../kernel/events/event-bus';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { MediaService } from './media.service';

const revealSchema = z.object({ justification: z.string().trim().min(10).max(500) }).strict();

class RevealDto extends createZodDto(revealSchema) {}

@ApiTags('admin')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops', 'support')
@Controller('v1/admin/media')
export class MediaAdminController {
  constructor(
    @Inject(MediaService) private readonly media: MediaService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @Post('assets/:assetId/read-url')
  @HttpCode(200)
  @ApiOperation({ operationId: 'revealMediaAsset', summary: 'Sign an identity-document read URL and audit it' })
  @ApiBody({ schema: openApiSchema(revealSchema) })
  async reveal(@CurrentUser() user: AuthenticatedUser, @Param('assetId') assetId: string, @Body() body: RevealDto) {
    await this.limits.hit(`admin:reveal:${user.id}`, 20, 24 * 60 * 60 * 1000, 'RATE_LIMITED');
    const result = await this.media.revealIdDocument(user.id, assetId, body.justification);
    const occurredAt = new Date().toISOString();
    await this.audit.append({
      actorType: 'admin',
      actorId: user.id,
      action: 'admin.pii_revealed',
      targetType: 'asset',
      targetId: assetId,
      metadata: { field: 'id_document', justification: body.justification.trim() },
    });
    await this.events.publish('admin.pii_revealed', {
      adminUserId: user.id,
      targetType: 'asset',
      targetId: assetId,
      field: 'id_document',
      occurredAt,
    });
    return result;
  }
}
