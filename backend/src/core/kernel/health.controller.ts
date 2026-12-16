import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from './auth/decorators';
import { commitSha, packageVersion } from './version';

@ApiTags('kernel')
@Public()
@Throttle({ default: { limit: 120, ttl: 60_000 } })
@Controller()
export class HealthController {
  @Get('health')
  @ApiOperation({ operationId: 'getHealth', summary: 'Process health' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['status', 'service', 'version', 'commit'],
      properties: {
        status: { type: 'string', enum: ['ok'] },
        service: { type: 'string', enum: ['backend'] },
        version: { type: 'string', example: '0.1.0' },
        commit: { type: 'string', example: 'dev' },
      },
    },
  })
  health(): { status: 'ok'; service: 'backend'; version: string; commit: string } {
    return {
      status: 'ok',
      service: 'backend',
      version: packageVersion(),
      commit: commitSha(),
    };
  }
}
