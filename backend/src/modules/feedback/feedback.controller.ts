import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CreateFeedbackDto, createFeedbackSchema, FeedbackStatusDto, feedbackStatusSchema, STATUSES } from './feedback.dto';
import { FeedbackService } from './feedback.service';

@ApiTags('feedback')
@ApiBearerAuth()
@Controller('v1/feedback')
export class FeedbackController {
  constructor(@Inject(FeedbackService) private readonly feedback: FeedbackService) {}

  @Post()
  @ApiOperation({ operationId: 'submitFeedback', summary: 'Send feedback from inside the app' })
  @ApiBody({ schema: openApiSchema(createFeedbackSchema) })
  submit(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateFeedbackDto) {
    return this.feedback.submit(user.id, body);
  }
}

@ApiTags('feedback')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops', 'support')
@Controller('v1/admin/feedback')
export class FeedbackAdminController {
  constructor(@Inject(FeedbackService) private readonly feedback: FeedbackService) {}

  @Get()
  @ApiOperation({ operationId: 'listFeedback', summary: 'Feedback, newest first' })
  @ApiQuery({ name: 'status', required: false, schema: { type: 'string', enum: [...STATUSES] } })
  @ApiQuery({ name: 'offset', required: false, schema: { type: 'integer' } })
  list(@Query('status') status?: string, @Query('offset') offset?: string) {
    return this.feedback.list(status, offset);
  }

  @Patch(':feedbackId')
  @ApiOperation({ operationId: 'setFeedbackStatus', summary: 'Move feedback to another status' })
  @ApiBody({ schema: openApiSchema(feedbackStatusSchema) })
  setStatus(@CurrentUser() admin: AuthenticatedUser, @Param('feedbackId') id: string, @Body() body: FeedbackStatusDto) {
    return this.feedback.setStatus(admin.id, id, body.status);
  }
}
