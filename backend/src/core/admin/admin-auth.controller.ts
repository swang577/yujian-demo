import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Public } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { AdminAuthService } from './admin-auth.service';

const phoneSchema = z.object({ phone: z.string().min(1).max(32) }).strict();
const verifySmsSchema = z
  .object({
    phone: z.string().min(1).max(32),
    code: z.string().regex(/^[0-9]{6}$/),
  })
  .strict();
const enrollSchema = z.object({ challengeToken: z.string().min(20) }).strict();
const totpSchema = z
  .object({
    challengeToken: z.string().min(20),
    totpCode: z.string().regex(/^[0-9]{6}$/),
  })
  .strict();

class AdminSmsRequestDto extends createZodDto(phoneSchema) {}
class AdminSmsVerifyDto extends createZodDto(verifySmsSchema) {}
class AdminEnrollDto extends createZodDto(enrollSchema) {}
class AdminTotpDto extends createZodDto(totpSchema) {}

@ApiTags('admin')
@Controller('v1/admin/auth')
export class AdminAuthController {
  constructor(@Inject(AdminAuthService) private readonly auth: AdminAuthService) {}

  @Public()
  @Post('sms/request')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminRequestSms', summary: 'Send an admin login SMS code' })
  @ApiBody({ schema: openApiSchema(phoneSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ ok: z.literal(true) })) })
  request(@Body() body: AdminSmsRequestDto) {
    return this.auth.requestSms(body.phone);
  }

  @Public()
  @Post('sms/verify')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminVerifySms', summary: 'Verify an admin SMS code and require TOTP' })
  @ApiBody({ schema: openApiSchema(verifySmsSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ mfaRequired: z.literal(true), challengeToken: z.string() })) })
  verifySms(@Body() body: AdminSmsVerifyDto) {
    return this.auth.verifySms(body.phone, body.code);
  }

  @Public()
  @Post('totp/enroll')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminEnrollTotp', summary: 'Enroll a TOTP secret after SMS verification' })
  @ApiBody({ schema: openApiSchema(enrollSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ secret: z.string(), otpauthUri: z.string() })) })
  enroll(@Body() body: AdminEnrollDto) {
    return this.auth.enrollTotp(body.challengeToken);
  }

  @Public()
  @Post('totp/verify')
  @HttpCode(200)
  @ApiOperation({ operationId: 'adminVerifyTotp', summary: 'Verify TOTP and issue admin tokens' })
  @ApiBody({ schema: openApiSchema(totpSchema) })
  @ApiOkResponse({
    schema: openApiSchema(z.object({ accessToken: z.string(), refreshToken: z.string(), expiresIn: z.number() })),
  })
  verifyTotp(@Body() body: AdminTotpDto) {
    return this.auth.verifyTotp(body.challengeToken, body.totpCode);
  }
}
