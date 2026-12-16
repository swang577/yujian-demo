import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { CardAdjustmentDto, cardAdjustmentSchema, TopUpDto, topUpSchema } from './member-card.dto';
import { MemberCardService } from './member-card.service';

function uuid(value: string): string {
  if (!z.uuid().safeParse(value).success) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}

@ApiTags('member-card')
@ApiBearerAuth()
@Controller('v1/member-card')
export class MemberCardController {
  constructor(@Inject(MemberCardService) private readonly cards: MemberCardService) {}

  @Get('me')
  @ApiOperation({ operationId: 'getMyMemberCards', summary: 'Own stored-money balances and recent entries' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.cards.mine(user.id);
  }
}

@ApiTags('member-card')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/member-card')
export class MemberCardMerchantController {
  constructor(@Inject(MemberCardService) private readonly cards: MemberCardService) {}

  @Get('closed-accounts')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'listClosedMemberCards', summary: 'Balances still owed to deleted accounts' })
  closed(@CurrentTenant() actor: TenantContext) {
    return this.cards.closedAccounts(actor);
  }

  @Get('accounts/:userId')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'getMemberCardAccount', summary: 'Read one customer balance and ledger' })
  account(@CurrentTenant() actor: TenantContext, @Param('userId') userId: string) {
    return this.cards.account(actor, uuid(userId));
  }

  @Post('accounts/:userId/top-ups')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'topUpMemberCard', summary: 'Record money received at the venue onto a card' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(topUpSchema) })
  topUp(
    @CurrentTenant() actor: TenantContext,
    @Param('userId') userId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: TopUpDto,
  ) {
    return this.cards.topUp(actor, uuid(userId), key ?? '', body);
  }

  @Post('accounts/:userId/adjustments')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'adjustMemberCard', summary: 'Correct a card balance with a reason' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ schema: openApiSchema(cardAdjustmentSchema) })
  adjust(
    @CurrentTenant() actor: TenantContext,
    @Param('userId') userId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: CardAdjustmentDto,
  ) {
    return this.cards.adjust(actor, uuid(userId), key ?? '', body);
  }
}
