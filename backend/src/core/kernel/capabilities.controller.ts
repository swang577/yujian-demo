import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RESOLVED_MODULES } from '../config/tokens';
import { OPEN_SPORTS } from '../sports/open-sports';
import { Public } from './auth/decorators';
import { buildCapabilities, type CapabilitiesResponse } from './capabilities';
import { ExtensionRegistry } from './extension-points';
import type { RegisteredModule } from './registry';

@ApiTags('kernel')
@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Controller('v1')
export class CapabilitiesController {
  constructor(
    @Inject(RESOLVED_MODULES) private readonly modules: readonly RegisteredModule[],
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  @Get('capabilities')
  @ApiOperation({ operationId: 'getCapabilities', summary: 'Installed modules and open sports' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['modules', 'sports'],
      properties: {
        modules: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'version'],
            properties: {
              id: { type: 'string' },
              version: { type: 'string' },
            },
          },
        },
        sports: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'open'],
            properties: {
              id: { type: 'string', enum: ['fencing', 'badminton'] },
              open: { type: 'boolean' },
            },
          },
        },
      },
    },
  })
  async capabilities(): Promise<CapabilitiesResponse> {
    const contributed = await this.extensions.capabilitySportsList();
    const sports = (contributed ?? [...OPEN_SPORTS]).filter((sport) => sport.open);
    return buildCapabilities(
      this.modules.map((mod) => ({ id: mod.manifest.id, version: mod.manifest.version })),
      sports,
    );
  }
}
