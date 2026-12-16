import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Public, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { currentIp } from '../kernel/http/request-context';
import { hmacSha256Hex } from '../kernel/security/hash';
import { ENV } from '../config/tokens';
import type { Env } from '../config/env';
import { IdentityService, type DevicePlatform } from './identity.service';

const phoneSchema = z.object({ phone: z.string().min(1).max(32) }).strict();
const verifySchema = z
  .object({
    phone: z.string().min(1).max(32),
    code: z.string().regex(/^[0-9]{6}$/),
    deviceLabel: z.string().max(80).optional(),
    platform: z.enum(['ios', 'android', 'web_merchant', 'web_admin']),
  })
  .strict();
const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) }).strict();
const logoutSchema = z.object({ refreshToken: z.string().min(20).max(200).optional() }).strict();
const deletionSchema = z.object({ code: z.string().regex(/^[0-9]{6}$/) }).strict();
const tokenResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number(),
  user: z.object({
    id: z.uuid(),
    roles: z.array(z.string()),
    realNameStatus: z.string(),
  }),
});

class SmsRequestDto extends createZodDto(phoneSchema) {}
class SmsVerifyDto extends createZodDto(verifySchema) {}
class RefreshDto extends createZodDto(refreshSchema) {}
class LogoutDto extends createZodDto(logoutSchema) {}
class DeletionDto extends createZodDto(deletionSchema) {}

@ApiTags('identity')
@Controller('v1/auth')
export class IdentityController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Post('sms/request')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ operationId: 'requestSmsCode', summary: 'Send a login SMS code' })
  @ApiBody({ schema: openApiSchema(phoneSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ ok: z.literal(true), retryAfter: z.null() })) })
  request(@Body() body: SmsRequestDto): Promise<{ ok: true; retryAfter: null }> {
    return this.identity.requestCode(body.phone, currentIp());
  }

  @Public()
  @Post('sms/verify')
  @HttpCode(200)
  @ApiOperation({ operationId: 'verifySmsCode', summary: 'Verify an SMS code and issue tokens' })
  @ApiBody({ schema: openApiSchema(verifySchema) })
  @ApiOkResponse({ schema: openApiSchema(tokenResponseSchema) })
  async verify(@Body() body: SmsVerifyDto, @Req() req: Request) {
    await this.limits.hit(`verify:${hmacSha256Hex(this.env.PHONE_HASH_SECRET, body.phone.trim())}`, 10, 60_000);
    return this.identity.verifyCode({
      phone: body.phone,
      code: body.code,
      platform: body.platform as DevicePlatform,
      userAgent: req.header('user-agent'),
      ip: currentIp(),
    });
  }

  @Public()
  @Post('token/refresh')
  @HttpCode(200)
  @ApiOperation({ operationId: 'refreshToken', summary: 'Rotate a refresh token' })
  @ApiBody({ schema: openApiSchema(refreshSchema) })
  @ApiOkResponse({ schema: openApiSchema(tokenResponseSchema) })
  refresh(@Body() body: RefreshDto) {
    return this.identity.refresh(body.refreshToken);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ operationId: 'logout', summary: 'Revoke the current session' })
  @ApiBody({ schema: openApiSchema(logoutSchema) })
  @ApiNoContentResponse()
  async logout(@Body() body: LogoutDto, @Req() req: Request): Promise<void> {
    const header = req.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : undefined;
    await this.identity.logout(token, body.refreshToken);
  }

  @Get('sessions')
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'listSessions', summary: 'List device sessions' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.identity.listSessions(user.id, user.sessionId);
  }

  @Delete('sessions/:sessionId')
  @HttpCode(204)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'revokeSession', summary: 'Revoke a device session' })
  @ApiNoContentResponse()
  async revoke(@CurrentUser() user: AuthenticatedUser, @Param('sessionId') sessionId: string): Promise<void> {
    await this.identity.revokeSession(user.id, sessionId);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'getMe', summary: 'Current user' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.identity.me(user.id);
  }

  @Post('account/deletion/request')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'requestAccountDeletion', summary: 'Schedule account deletion after a fresh SMS code' })
  @ApiBody({ schema: openApiSchema(deletionSchema) })
  deletion(@CurrentUser() user: AuthenticatedUser, @Body() body: DeletionDto) {
    return this.identity.requestDeletion(user.id, body.code);
  }

  @Post('account/deletion/cancel')
  @HttpCode(200)
  @ApiBearerAuth()
  @AllowPendingConsent()
  @ApiOperation({ operationId: 'cancelAccountDeletion', summary: 'Cancel a scheduled account deletion' })
  cancel(@CurrentUser() user: AuthenticatedUser) {
    return this.identity.cancelDeletion(user.id);
  }
}
