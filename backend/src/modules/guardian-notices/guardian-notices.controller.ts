import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../core/kernel/auth/decorators';

@ApiTags('guardian-notices')
@Public()
@Throttle({ default: { limit: 120, ttl: 60_000 } })
@Controller('v1/guardian-notices')
export class GuardianNoticesController {
  @Get('health')
  @ApiOperation({ operationId: 'guardianNoticesHealth', summary: 'Guardian notices module probe' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['status'],
      properties: { status: { type: 'string', enum: ['ok'] } },
    },
  })
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
