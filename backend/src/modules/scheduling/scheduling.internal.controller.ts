import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { ConfirmDto, confirmSchema, HoldDto, holdSchema, ReleaseDto, releaseSchema } from './scheduling.dto';
import { InternalServiceGuard } from './scheduling.guard';
import { SchedulingService } from './scheduling.service';

@ApiTags('scheduling')
@ApiHeader({ name: 'X-Internal-Service-Token', required: true })
@Public()
@UseGuards(InternalServiceGuard)
@Controller('v1/scheduling/internal/slots')
export class SchedulingInternalController {
  constructor(@Inject(SchedulingService) private readonly scheduling: SchedulingService) {}

  @Post('hold')
  @HttpCode(200)
  @ApiOperation({ operationId: 'holdSchedulingSlots', summary: 'Hold free slots for an order' })
  @ApiBody({ schema: openApiSchema(holdSchema) })
  hold(@Body() body: HoldDto) {
    return this.scheduling.holdSlots(body);
  }

  @Post('release')
  @HttpCode(200)
  @ApiOperation({ operationId: 'releaseSchedulingSlots', summary: 'Release holds for an order' })
  @ApiBody({ schema: openApiSchema(releaseSchema) })
  release(@Body() body: ReleaseDto) {
    return this.scheduling.releaseSlots(body.orderId);
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({ operationId: 'confirmSchedulingSlots', summary: 'Confirm holds for an order' })
  @ApiBody({ schema: openApiSchema(confirmSchema) })
  confirm(@Body() body: ConfirmDto) {
    return this.scheduling.confirmSlots(body.orderId, body.bookingRef);
  }
}
