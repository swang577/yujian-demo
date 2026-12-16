import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { CATEGORIES } from './notifications.policy';
import { NotificationsService } from './notifications.service';

const preferenceItemSchema = z
  .object({
    category: z.enum(CATEGORIES),
    pushEnabled: z.boolean(),
    smsEnabled: z.boolean(),
  })
  .strict();

const preferencesSchema = z.object({ categories: z.array(preferenceItemSchema).max(20) }).strict();

const deviceSchema = z
  .object({
    deviceId: z.string().min(1).max(200),
    platform: z.enum(['ios', 'android']),
    token: z.string().min(1).max(4096),
    appVersion: z.string().min(1).max(40),
  })
  .strict();

const sendSchema = z
  .object({
    userId: z.uuid(),
    templateKey: z.string().min(1).max(120),
    locale: z.enum(['zh-CN', 'en']).optional(),
    payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
    category: z.enum(CATEGORIES),
    critical: z.boolean().optional(),
  })
  .strict();

const inboxItemSchema = z.object({
  id: z.uuid(),
  category: z.enum(CATEGORIES),
  title: z.string(),
  body: z.string(),
  deepLink: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});

const inboxListSchema = z.object({
  items: z.array(inboxItemSchema),
  nextCursor: z.string().nullable(),
});

const deviceViewSchema = z.object({
  deviceId: z.string(),
  platform: z.enum(['ios', 'android']),
  appVersion: z.string(),
  lastSeenAt: z.string(),
});

class PreferencesDto extends createZodDto(preferencesSchema) {}
class DeviceDto extends createZodDto(deviceSchema) {}
class SendDto extends createZodDto(sendSchema) {}

@ApiTags('notifications')
@ApiBearerAuth()
@Throttle({ default: { limit: 1000, ttl: 60_000 } })
@Controller('v1/notifications')
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get('inbox')
  @ApiOperation({ operationId: 'listNotificationInbox', summary: 'List the signed-in user inbox' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ schema: openApiSchema(inboxListSchema) })
  inbox(@CurrentUser() user: AuthenticatedUser, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.notifications.listInbox(user.id, cursor, limit);
  }

  @Post('inbox/read-all')
  @HttpCode(200)
  @ApiOperation({ operationId: 'markNotificationInboxReadAll', summary: 'Mark every inbox message read' })
  @ApiOkResponse({ schema: openApiSchema(z.object({ updated: z.number().int() })) })
  readAll(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post('inbox/:messageId/read')
  @HttpCode(200)
  @ApiOperation({ operationId: 'markNotificationRead', summary: 'Mark one inbox message read' })
  @ApiOkResponse({ schema: openApiSchema(inboxItemSchema) })
  read(@CurrentUser() user: AuthenticatedUser, @Param('messageId') messageId: string) {
    return this.notifications.markRead(user.id, messageId);
  }

  @Get('preferences')
  @ApiOperation({ operationId: 'getNotificationPreferences', summary: 'Read notification preferences' })
  @ApiOkResponse({ schema: openApiSchema(preferencesSchema) })
  preferences(@CurrentUser() user: AuthenticatedUser) {
    return this.notifications.getPreferences(user.id);
  }

  @Put('preferences')
  @ApiOperation({ operationId: 'putNotificationPreferences', summary: 'Update notification preferences' })
  @ApiBody({ schema: openApiSchema(preferencesSchema) })
  @ApiOkResponse({ schema: openApiSchema(preferencesSchema) })
  putPreferences(@CurrentUser() user: AuthenticatedUser, @Body() body: PreferencesDto) {
    return this.notifications.putPreferences(user.id, body.categories);
  }

  @Put('devices')
  @ApiOperation({ operationId: 'putNotificationDevice', summary: 'Register or refresh a push device' })
  @ApiBody({ schema: openApiSchema(deviceSchema) })
  @ApiOkResponse({ schema: openApiSchema(deviceViewSchema) })
  putDevice(@CurrentUser() user: AuthenticatedUser, @Body() body: DeviceDto) {
    return this.notifications.putDevice(user.id, body);
  }

  @Delete('devices/:deviceId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteNotificationDevice', summary: 'Remove a push device' })
  deleteDevice(@CurrentUser() user: AuthenticatedUser, @Param('deviceId') deviceId: string) {
    return this.notifications.deleteDevice(user.id, deviceId);
  }

  @Post('send')
  @Roles('platform_admin', 'ops')
  @ApiOperation({ operationId: 'sendNotification', summary: 'Send a notification for a registered template' })
  @ApiBody({ schema: openApiSchema(sendSchema) })
  @ApiCreatedResponse({ schema: openApiSchema(inboxItemSchema) })
  send(@Body() body: SendDto) {
    return this.notifications.send({
      userId: body.userId,
      templateKey: body.templateKey,
      locale: body.locale,
      payload: body.payload,
      category: body.category,
      critical: body.critical,
    });
  }
}
