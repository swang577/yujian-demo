import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CurrentTenant, MerchantAccess, TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import { ProfileBodyDto, VenueBodyDto, profileBodySchema, venueBodySchema } from './clubs.dto';
import { requireUuid } from './clubs.http';
import { ClubsService } from './clubs.service';

@ApiTags('clubs')
@ApiBearerAuth()
@UseGuards(TenantScopedGuard)
@Controller('v1/clubs/me')
export class ClubsMerchantController {
  constructor(@Inject(ClubsService) private readonly clubs: ClubsService) {}

  @Get()
  @MerchantAccess('owner', 'manager', 'front_desk', 'coach')
  @ApiOperation({ operationId: 'getMyClub', summary: 'Read the own profile, venues and unpublished locations' })
  mine(@CurrentTenant() actor: TenantContext) {
    return this.clubs.mine(actor);
  }

  @Put()
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'saveMyClub', summary: 'Create or update the club profile' })
  @ApiBody({ schema: openApiSchema(profileBodySchema) })
  save(@CurrentTenant() actor: TenantContext, @Body() body: ProfileBodyDto) {
    return this.clubs.saveProfile(actor, body);
  }

  @Post('publish')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'publishMyClub', summary: 'Publish the club profile' })
  publish(@CurrentTenant() actor: TenantContext) {
    return this.clubs.publish(actor);
  }

  @Post('unpublish')
  @HttpCode(200)
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'unpublishMyClub', summary: 'Take the club profile out of the directory' })
  unpublish(@CurrentTenant() actor: TenantContext) {
    return this.clubs.unpublish(actor);
  }

  @Put('venues/:locationId')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'publishMyVenue', summary: 'Publish or refresh the venue for one of the own locations' })
  @ApiBody({ schema: openApiSchema(venueBodySchema) })
  publishVenue(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string, @Body() body: VenueBodyDto) {
    return this.clubs.publishVenue(actor, requireUuid(locationId), body);
  }

  @Delete('venues/:locationId')
  @MerchantAccess('owner', 'manager')
  @ApiOperation({ operationId: 'hideMyVenue', summary: 'Hide one of the own venues' })
  hideVenue(@CurrentTenant() actor: TenantContext, @Param('locationId') locationId: string) {
    return this.clubs.hideOwnVenue(actor, requireUuid(locationId));
  }
}
