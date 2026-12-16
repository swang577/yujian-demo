import { Body, Controller, Get, Inject, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, Roles, type AuthenticatedUser } from '../auth/decorators';
import { openApiSchema } from '../http/openapi-schema';
import { RateLimiter } from '../http/rate-limiter';
import { FeatureFlagsService } from './feature-flags.service';

const patchFlagSchema = z
  .object({
    enabled: z.boolean(),
    counselOpinionReference: z.string().min(1).max(200).optional(),
    notes: z.string().max(2000).optional(),
  })
  .strict();
class PatchFlagDto extends createZodDto(patchFlagSchema) {}

const flagSchema = z.object({
  key: z.string(),
  enabled: z.boolean(),
  updatedAt: z.iso.datetime(),
});

@ApiTags('kernel')
@ApiBearerAuth()
@Roles('super_admin', 'ops', 'support', 'moderator')
@Controller('v1/admin/feature-flags')
export class FeatureFlagsController {
  constructor(
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listFeatureFlags', summary: 'List feature flags' })
  @ApiOkResponse({ schema: openApiSchema(z.object({ flags: z.array(z.object({ key: z.string(), enabled: z.boolean(), description: z.string(), updatedAt: z.iso.datetime() })) })) })
  async list(@CurrentUser() user: AuthenticatedUser): Promise<{ flags: { key: string; enabled: boolean; description: string; updatedAt: string }[] }> {
    await this.limits.hit(`flags:${user.id}`, 30, 60_000);
    return { flags: await this.flags.list() };
  }

  @Patch(':key')
  @Roles('super_admin')
  @ApiOperation({ operationId: 'patchFeatureFlag', summary: 'Toggle a feature flag' })
  @ApiBody({ schema: openApiSchema(patchFlagSchema) })
  @ApiOkResponse({ schema: openApiSchema(flagSchema) })
  async patch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('key') key: string,
    @Body() body: PatchFlagDto,
  ): Promise<{ key: string; enabled: boolean; updatedAt: string }> {
    await this.limits.hit(`flags:${user.id}`, 30, 60_000);
    return this.flags.setEnabled(key, body.enabled, user.id, {
      reference: body.counselOpinionReference,
      notes: body.notes,
    });
  }
}
