import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { MediaService } from './media.service';
import { CONTENT_TYPE_LIST, MAX_BYTES, PURPOSES, VARIANTS, type Purpose, type VariantName } from './media.policy';

const uploadIntentSchema = z
  .object({
    purpose: z.enum(PURPOSES),
    contentType: z.string().min(1).max(120),
    byteSize: z.number().int().positive(),
    checksumSha256: z.string().min(1).max(120).optional(),
  })
  .strict();

const uploadIntentOpenApi = uploadIntentSchema
  .extend({
    contentType: z.enum(CONTENT_TYPE_LIST),
    byteSize: z.number().int().positive().max(MAX_BYTES),
  })
  .strict();

const completeSchema = z.object({ etag: z.string().min(1).max(200) }).strict();

const readSchema = z.object({ variant: z.enum(VARIANTS) }).strict();

const batchSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            assetId: z.uuid(),
            variant: z.enum(VARIANTS),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

class UploadIntentDto extends createZodDto(uploadIntentSchema) {}
class CompleteDto extends createZodDto(completeSchema) {}
class ReadDto extends createZodDto(readSchema) {}
class BatchDto extends createZodDto(batchSchema) {}

@ApiTags('media')
@ApiBearerAuth()
@Controller('v1/media')
export class MediaController {
  constructor(@Inject(MediaService) private readonly media: MediaService) {}

  @Post('upload-intents')
  @ApiOperation({ operationId: 'createUploadIntent', summary: 'Create a presigned image upload' })
  @ApiBody({ schema: openApiSchema(uploadIntentOpenApi) })
  createIntent(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-tenant-id') tenantHeader: string | string[] | undefined,
    @Body() body: UploadIntentDto,
  ) {
    return this.media.createIntent(user, headerValue(tenantHeader), {
      purpose: body.purpose as Purpose,
      contentType: body.contentType,
      byteSize: body.byteSize,
      checksumSha256: body.checksumSha256,
    });
  }

  @Post('assets/batch-read-url')
  @HttpCode(200)
  @ApiOperation({ operationId: 'batchMediaReadUrl', summary: 'Sign read URLs for up to 20 assets' })
  @ApiBody({ schema: openApiSchema(batchSchema) })
  batchRead(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-tenant-id') tenantHeader: string | string[] | undefined,
    @Body() body: BatchDto,
  ) {
    return this.media.batchReadUrl(
      user,
      headerValue(tenantHeader),
      body.items.map((item) => ({ assetId: item.assetId, variant: item.variant as VariantName })),
    );
  }

  @Post('assets/:assetId/complete')
  @HttpCode(202)
  @ApiOperation({ operationId: 'completeMediaUpload', summary: 'Finish an upload after the object is stored' })
  @ApiBody({ schema: openApiSchema(completeSchema) })
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-tenant-id') tenantHeader: string | string[] | undefined,
    @Param('assetId') assetId: string,
    @Body() body: CompleteDto,
  ) {
    return this.media.complete(user, headerValue(tenantHeader), assetId, body.etag);
  }

  @Get('assets/:assetId')
  @ApiOperation({ operationId: 'getMediaAsset', summary: 'Read asset status and variant names' })
  getAsset(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-tenant-id') tenantHeader: string | string[] | undefined,
    @Param('assetId') assetId: string,
  ) {
    return this.media.getAsset(user, headerValue(tenantHeader), assetId);
  }

  @Post('assets/:assetId/read-url')
  @HttpCode(200)
  @ApiOperation({ operationId: 'createMediaReadUrl', summary: 'Sign a short-lived read URL' })
  @ApiBody({ schema: openApiSchema(readSchema) })
  readUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('x-tenant-id') tenantHeader: string | string[] | undefined,
    @Param('assetId') assetId: string,
    @Body() body: ReadDto,
  ) {
    return this.media.readUrl(user, headerValue(tenantHeader), assetId, body.variant as VariantName);
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
