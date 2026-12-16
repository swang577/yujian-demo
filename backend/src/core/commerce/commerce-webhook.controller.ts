import { Controller, Header, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { webhookAckSchema } from './commerce.schema';
import { CommerceService } from './commerce.service';

type SignedRequest = Request & { rawBody?: Buffer };

@ApiTags('commerce')
@Public()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/commerce/webhooks')
export class CommerceWebhookController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Post('wechatpay')
  @HttpCode(200)
  @ApiOperation({ operationId: 'wechatPaymentWebhook', summary: 'Accept a signed WeChat Pay payment or refund callback' })
  @ApiHeader({ name: 'Wechatpay-Signature', required: true })
  @ApiOkResponse({ schema: openApiSchema(webhookAckSchema) })
  wechatpay(@Req() request: SignedRequest) {
    return this.commerce.handleProviderNotification('wechatpay', request.headers, request.rawBody ?? Buffer.alloc(0));
  }

  /** Alipay redelivers until it reads exactly the word `success`. */
  @Post('alipay')
  @HttpCode(200)
  @Header('content-type', 'text/plain; charset=utf-8')
  @ApiOperation({ operationId: 'alipayPaymentWebhook', summary: 'Accept a signed Alipay payment callback' })
  @ApiOkResponse({ schema: { type: 'string', enum: ['success'] } })
  async alipay(@Req() request: SignedRequest) {
    await this.commerce.handleProviderNotification('alipay', request.headers, request.rawBody ?? Buffer.alloc(0));
    return 'success';
  }
}

@ApiTags('commerce')
@Public()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/webhooks/payments')
export class PaymentWebhookAliasController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Post('wechatpay')
  @HttpCode(200)
  @ApiOperation({ operationId: 'wechatPaymentWebhookAlias', summary: 'Accept a signed WeChat Pay payment or refund callback' })
  @ApiHeader({ name: 'Wechatpay-Signature', required: true })
  @ApiOkResponse({ schema: openApiSchema(webhookAckSchema) })
  wechatpay(@Req() request: SignedRequest) {
    return this.commerce.handleProviderNotification('wechatpay', request.headers, request.rawBody ?? Buffer.alloc(0));
  }

  /** Alipay redelivers until it reads exactly the word `success`. */
  @Post('alipay')
  @HttpCode(200)
  @Header('content-type', 'text/plain; charset=utf-8')
  @ApiOperation({ operationId: 'alipayPaymentWebhookAlias', summary: 'Accept a signed Alipay payment callback' })
  @ApiOkResponse({ schema: { type: 'string', enum: ['success'] } })
  async alipay(@Req() request: SignedRequest) {
    await this.commerce.handleProviderNotification('alipay', request.headers, request.rawBody ?? Buffer.alloc(0));
    return 'success';
  }
}
