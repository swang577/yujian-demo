import { Controller, Headers, HttpCode, Inject, Module, Post, Req } from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { CommerceModule } from './commerce.module';
import { webhookAckSchema } from './commerce.schema';
import { CommerceService } from './commerce.service';

type SignedRequest = Request & { rawBody?: Buffer };

@ApiTags('commerce')
@Public()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/commerce/webhooks')
export class MockPaymentWebhookController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Post('mock')
  @HttpCode(200)
  @ApiOperation({ operationId: 'mockPaymentWebhook', summary: 'Accept a signed mock payment callback' })
  @ApiHeader({ name: 'X-Mock-Signature', required: true })
  @ApiOkResponse({ schema: openApiSchema(webhookAckSchema) })
  mock(@Req() request: SignedRequest, @Headers('x-mock-signature') signature: string | string[] | undefined) {
    return this.commerce.handleWebhook(request.rawBody ?? Buffer.alloc(0), headerValue(signature));
  }
}

@ApiTags('commerce')
@Public()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/webhooks/payments')
export class MockPaymentWebhookAliasController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Post('mock')
  @HttpCode(200)
  @ApiOperation({ operationId: 'mockPaymentWebhookAlias', summary: 'Accept a signed mock payment callback' })
  @ApiOkResponse({ schema: openApiSchema(webhookAckSchema) })
  mock(@Req() request: SignedRequest, @Headers('x-mock-signature') signature: string | string[] | undefined) {
    return this.commerce.handleWebhook(request.rawBody ?? Buffer.alloc(0), headerValue(signature));
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The mock payment callback. `AppModule` leaves this module out in production, so the routes do not exist there. */
@Module({ imports: [CommerceModule], controllers: [MockPaymentWebhookController, MockPaymentWebhookAliasController] })
export class CommerceMockWebhookModule {}
