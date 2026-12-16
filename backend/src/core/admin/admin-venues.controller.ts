import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import {
  AdminCoachDto,
  adminCoachSchema,
  adminLocationListSchema,
  AdminStaffDto,
  adminStaffSchema,
  AdminVenueDto,
  adminVenueSchema,
} from './admin-venues.dto';
import { AdminVenuesService } from './admin-venues.service';

@ApiTags('admin')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/admin/venues')
export class AdminVenuesController {
  constructor(@Inject(AdminVenuesService) private readonly venues: AdminVenuesService) {}

  @Get('locations')
  @ApiOperation({ operationId: 'adminListVenueLocations', summary: 'Venue locations across the platform' })
  @ApiQuery({ name: 'q', required: false, description: 'Part of the venue or location name' })
  @ApiQuery({ name: 'tenantId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(adminLocationListSchema) })
  locations(
    @Query('q') q?: string,
    @Query('tenantId') tenantId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.venues.listLocations({ q, tenantId, cursor, limit });
  }

  @Post()
  @ApiOperation({ operationId: 'adminCreateVenue', summary: 'Create a venue for its owner' })
  @ApiBody({ schema: openApiSchema(adminVenueSchema) })
  create(@CurrentUser() admin: AuthenticatedUser, @Body() body: AdminVenueDto) {
    return this.venues.createVenue(admin, body);
  }

  @Post(':tenantId/staff')
  @ApiOperation({ operationId: 'adminAddVenueStaff', summary: 'Add a staff account to a venue by phone' })
  @ApiBody({ schema: openApiSchema(adminStaffSchema) })
  staff(@CurrentUser() admin: AuthenticatedUser, @Param('tenantId') tenantId: string, @Body() body: AdminStaffDto) {
    return this.venues.addStaff(admin, tenantId, body);
  }

  @Post(':tenantId/coaches')
  @ApiOperation({ operationId: 'adminAddVenueCoach', summary: 'Add a coach account and bookable profile to a venue' })
  @ApiBody({ schema: openApiSchema(adminCoachSchema) })
  coach(@CurrentUser() admin: AuthenticatedUser, @Param('tenantId') tenantId: string, @Body() body: AdminCoachDto) {
    return this.venues.addCoach(admin, tenantId, body);
  }
}
