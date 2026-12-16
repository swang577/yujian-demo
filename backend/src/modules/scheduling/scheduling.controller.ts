import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ApiException } from '../../core/kernel/http/api.exception';
import { SchedulingService } from './scheduling.service';

@ApiTags('scheduling')
@ApiBearerAuth()
@Controller('v1/scheduling')
export class SchedulingAvailabilityController {
  constructor(@Inject(SchedulingService) private readonly scheduling: SchedulingService) {}

  @Get('locations/:locationId/slots')
  @ApiOperation({ operationId: 'listLocationSlots', summary: 'List bookable slots at a location' })
  @ApiQuery({ name: 'from', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'to', required: true, schema: { type: 'string', format: 'date' } })
  @ApiQuery({ name: 'resourceType', required: false, schema: { type: 'string', enum: ['court', 'piste', 'coach', 'room'] } })
  listLocationSlots(
    @Param('locationId') locationId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('resourceType') resourceType?: string,
  ) {
    if (!z.uuid().safeParse(locationId).success) throw new ApiException(400, 'VALIDATION_FAILED');
    return this.scheduling.listLocationSlots({ locationId, from, to, resourceType });
  }
}
