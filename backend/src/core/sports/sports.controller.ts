import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { AllowPendingConsent, claimsToUser, CurrentUser, Public, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { verifyAccessToken } from '../kernel/auth/jwt';
import { ApiException } from '../kernel/http/api.exception';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { SportsService } from './sports.service';

const notifySchema = z.object({ phone: z.string().min(8).max(20).optional() }).strict();
const schemaPublishSchema = z
  .object({
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    jsonSchema: z.record(z.string(), z.unknown()),
  })
  .strict();
const openSchema = z.object({ open: z.boolean() }).strict();

class NotifyDto extends createZodDto(notifySchema) {}
class SchemaPublishDto extends createZodDto(schemaPublishSchema) {}
class OpenDto extends createZodDto(openSchema) {}

@ApiTags('sports')
@Controller('v1/sports')
export class SportsController {
  constructor(
    @Inject(SportsService) private readonly sports: SportsService,
    @Inject(ENV) private readonly env: Env,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ operationId: 'listSports', summary: 'List sports and whether they are open' })
  @ApiQuery({ name: 'lang', required: false })
  list(@Query('lang') lang?: string) {
    return this.sports.list(lang);
  }

  @Public()
  @Get(':sportId/schema')
  @ApiOperation({ operationId: 'getSportSchema', summary: 'Active profile JSON Schema for a sport' })
  schema(@Param('sportId') sportId: string) {
    return this.sports.schema(sportId);
  }

  @Public()
  @Get(':sportId/guide')
  @ApiOperation({ operationId: 'getSportGuide', summary: 'Bilingual sport guide' })
  @ApiQuery({ name: 'lang', required: false })
  guide(@Param('sportId') sportId: string, @Query('lang') lang?: string) {
    return this.sports.guide(sportId, lang);
  }

  @Public()
  @Get(':sportId')
  @ApiOperation({ operationId: 'getSport', summary: 'Sport detail and level scale' })
  @ApiQuery({ name: 'lang', required: false })
  get(@Param('sportId') sportId: string, @Query('lang') lang?: string) {
    return this.sports.get(sportId, lang);
  }

  @Public()
  @Post(':sportId/notify-me')
  @HttpCode(200)
  @ApiOperation({ operationId: 'notifySportOpen', summary: 'Register for push and in-app notice when a closed sport opens' })
  @ApiBody({ schema: openApiSchema(notifySchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ registered: z.literal(true) })) })
  async notify(@Param('sportId') sportId: string, @Body() body: NotifyDto, @Req() req: Request) {
    const user = await this.optionalUser(req);
    const phone = body.phone ?? null;
    if (!user && !phone) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.sports.notify({ sportId, accountId: user?.id ?? null, phone });
  }

  private async optionalUser(req: Request): Promise<AuthenticatedUser | null> {
    const header = req.header('authorization');
    if (!header) return null;
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) throw new ApiException(401, 'UNAUTHORIZED');
    const claims = verifyAccessToken(token, this.env.JWT_ACCESS_SECRET);
    if (claims.realm === 'admin' || claims.purpose === 'admin_sms_challenge') throw new ApiException(403, 'WRONG_AUTH_REALM');
    const session = await this.pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM core_identity.device_sessions WHERE id = $1 AND user_id = $2',
      [claims.sid, claims.sub],
    );
    const row = session.rows[0];
    if (!row || row.revoked_at) throw new ApiException(401, 'UNAUTHORIZED');
    return claimsToUser(claims);
  }
}

@ApiTags('sports')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/admin/sports')
export class SportsAdminController {
  constructor(@Inject(SportsService) private readonly sports: SportsService) {}

  @Put(':sportId/schema')
  @ApiOperation({ operationId: 'publishSportSchema', summary: 'Publish an immutable profile schema version' })
  @ApiBody({ schema: openApiSchema(schemaPublishSchema) })
  publish(@CurrentUser() user: AuthenticatedUser, @Param('sportId') sportId: string, @Body() body: SchemaPublishDto) {
    return this.sports.publishSchema({ sportId, version: body.version, jsonSchema: body.jsonSchema, actorId: user.id });
  }

  @Patch(':sportId')
  @ApiOperation({ operationId: 'setSportOpen', summary: 'Open or close a sport and notify the waitlist by push and inbox' })
  @ApiBody({ schema: openApiSchema(openSchema) })
  open(@CurrentUser() user: AuthenticatedUser, @Param('sportId') sportId: string, @Body() body: OpenDto) {
    return this.sports.setOpen(sportId, body.open, user.id);
  }
}
