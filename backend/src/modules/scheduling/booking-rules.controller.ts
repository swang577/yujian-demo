import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { ApiException } from '../../core/kernel/http/api.exception';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { BookingRulesService } from './booking-rules.service';
import { BookingRulesDto, bookingRulesSchema, ReasonDto, reasonSchema } from './booking.dto';

function uuid(value: string | undefined): string {
  if (!value || !z.uuid().safeParse(value).success) throw new ApiException(400, 'VALIDATION_FAILED');
  return value;
}

@ApiTags('scheduling')
@Controller('v1/scheduling')
export class BookingRulesController {
  constructor(@Inject(BookingRulesService) private readonly rules: BookingRulesService) {}

  @Public()
  @Get('locations/:locationId/booking-rules')
  @ApiOperation({ operationId: 'getBookingRules', summary: 'Read the booking rules of a location' })
  read(@Param('locationId') locationId: string) {
    return this.rules.publicRules(uuid(locationId));
  }

  @ApiBearerAuth()
  @Get('booking-status')
  @ApiOperation({ operationId: 'getBookingStatus', summary: 'Own no-show strikes and suspension at one merchant' })
  @ApiQuery({ name: 'tenantId', required: true })
  status(@CurrentUser() user: AuthenticatedUser, @Query('tenantId') tenantId?: string) {
    return this.rules.status(user.id, uuid(tenantId));
  }
}

@ApiTags('scheduling')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@UseGuards(TenantScopedGuard)
@Controller('v1/scheduling')
export class BookingRulesMerchantController {
  constructor(@Inject(BookingRulesService) private readonly rules: BookingRulesService) {}

  @Put('locations/:locationId/booking-rules')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'saveBookingRules', summary: 'Change the booking rules of a location' })
  @ApiBody({ schema: openApiSchema(bookingRulesSchema) })
  save(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string, @Body() body: BookingRulesDto) {
    return this.rules.save(actor, uuid(locationId), body);
  }

  @Get('no-shows')
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'listNoShows', summary: 'Recent no-shows and suspensions' })
  list(@CurrentTenant() actor: TenantContext) {
    return this.rules.listNoShows(actor);
  }

  @Post('no-shows/:noShowId/waive')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager', 'front_desk')
  @ApiOperation({ operationId: 'waiveNoShow', summary: 'Drop a no-show strike with a reason' })
  @ApiBody({ schema: openApiSchema(reasonSchema) })
  waive(@CurrentTenant() actor: TenantContext, @Param('noShowId') noShowId: string, @Body() body: ReasonDto) {
    return this.rules.waiveNoShow(actor, uuid(noShowId), body.reason);
  }
}
