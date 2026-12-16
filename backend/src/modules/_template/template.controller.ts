import { Controller, Get, Inject } from '@nestjs/common';
import { ApiExcludeController, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../core/kernel/auth/decorators';
import { TemplateService } from './template.service';

@ApiExcludeController()
@ApiTags('template')
@Public()
@Controller('v1/template')
export class TemplateController {
  constructor(@Inject(TemplateService) private readonly template: TemplateService) {}

  @Get('ping')
  @ApiOperation({ summary: 'Record a template ping and publish template.pinged' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['id', 'message'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        message: { type: 'string', example: 'pong' },
      },
    },
  })
  ping(): Promise<{ id: string; message: string }> {
    return this.template.ping();
  }
}
