import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import {
  CreateMessageDto,
  CreateSessionDto,
  createMessageSchema,
  createSessionSchema,
  disclosureSchema,
  messageListSchema,
  messageResponseSchema,
  sessionResponseSchema,
} from './ai-advisor.dto';
import { AiAdvisorService } from './ai-advisor.service';

@ApiTags('ai-advisor')
@ApiBearerAuth()
@Controller('v1/ai-advisor')
export class AiAdvisorController {
  constructor(@Inject(AiAdvisorService) private readonly advisor: AiAdvisorService) {}

  @Get('disclosure')
  @ApiOperation({ operationId: 'getAdvisorDisclosure', summary: 'Model name, filing number, and test-environment label' })
  @ApiOkResponse({ schema: openApiSchema(disclosureSchema) })
  disclosure() {
    return this.advisor.disclosure();
  }

  @Post('sessions')
  @HttpCode(201)
  @ApiOperation({ operationId: 'createAdvisorSession', summary: 'Start a gear advisor session for a phone-verified account' })
  @ApiBody({ schema: openApiSchema(createSessionSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(sessionResponseSchema) })
  createSession(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateSessionDto) {
    return this.advisor.createSession(user, body);
  }

  @Post('sessions/:sessionId/messages')
  @HttpCode(200)
  @ApiOperation({ operationId: 'createAdvisorMessage', summary: 'Ask the gear advisor. Answers cite published specifications.' })
  @ApiBody({ schema: openApiSchema(createMessageSchema) })
  @ApiOkResponse({ schema: openApiSchema(messageResponseSchema) })
  createMessage(@CurrentUser() user: AuthenticatedUser, @Param('sessionId') sessionId: string, @Body() body: CreateMessageDto) {
    return this.advisor.postMessage(user, sessionId, body);
  }

  @Get('sessions/:sessionId/messages')
  @ApiOperation({ operationId: 'listAdvisorMessages', summary: 'Paginated history for the session owner' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(messageListSchema) })
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId') sessionId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.advisor.listMessages(user, sessionId, { cursor, limit });
  }
}
