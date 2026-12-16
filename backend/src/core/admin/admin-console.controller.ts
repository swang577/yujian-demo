import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { AdminConsoleService } from './admin-console.service';

const ADMIN_ROLES = ['super_admin', 'ops', 'support', 'moderator'] as const;
const decisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject', 'suspend']),
    notes: z.string().max(2000).optional(),
  })
  .strict();
const revealSchema = z
  .object({
    field: z.literal('phone'),
    justification: z.string().trim().min(10).max(500),
  })
  .strict();

class DecisionDto extends createZodDto(decisionSchema) {}
class RevealPhoneDto extends createZodDto(revealSchema) {}

@ApiTags('admin')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles(...ADMIN_ROLES)
@Controller('v1/admin')
export class AdminConsoleController {
  constructor(@Inject(AdminConsoleService) private readonly console: AdminConsoleService) {}

  @Get('tenants/onboarding')
  @Roles('super_admin', 'ops')
  @ApiOperation({ operationId: 'listOnboarding', summary: 'List tenants in the onboarding queue' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listOnboarding(@Query('status') status?: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.console.listOnboarding({ status, cursor, limit });
  }

  @Get('tenants/:tenantId/onboarding')
  @Roles('super_admin', 'ops')
  @ApiOperation({ operationId: 'getOnboarding', summary: 'Onboarding checklist for one tenant' })
  getOnboarding(@Param('tenantId') tenantId: string) {
    return this.console.getOnboarding(tenantId);
  }

  @Post('tenants/:tenantId/onboarding/decision')
  @HttpCode(200)
  @Roles('super_admin', 'ops')
  @ApiOperation({ operationId: 'decideOnboarding', summary: 'Approve, reject, or suspend a submitted tenant' })
  @ApiBody({ schema: openApiSchema(decisionSchema) })
  decide(@CurrentUser() user: AuthenticatedUser, @Param('tenantId') tenantId: string, @Body() body: DecisionDto) {
    return this.console.decide(user.id, tenantId, body.decision, body.notes);
  }

  @Get('users')
  @ApiOperation({ operationId: 'searchAdminUsers', summary: 'Search users with masked phones' })
  @ApiQuery({ name: 'phone', required: false })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  searchUsers(
    @CurrentUser() user: AuthenticatedUser,
    @Query('phone') phone?: string,
    @Query('userId') userId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.console.searchUsers(user, { phone, userId, cursor, limit });
  }

  @Post('users/:userId/reveal')
  @HttpCode(200)
  @Roles('super_admin', 'ops', 'support')
  @ApiOperation({ operationId: 'revealUserPhone', summary: 'Reveal a user phone once and audit it' })
  @ApiBody({ schema: openApiSchema(revealSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ phone: z.string() })) })
  reveal(@CurrentUser() user: AuthenticatedUser, @Param('userId') userId: string, @Body() body: RevealPhoneDto) {
    return this.console.revealPhone(user, userId, body.justification);
  }

  @Get('audit-log')
  @ApiOperation({ operationId: 'searchAuditLog', summary: 'Search the kernel audit log' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'actor', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'tenant', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  audit(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('actor') actor?: string,
    @Query('action') action?: string,
    @Query('tenant') tenant?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.console.searchAudit(user, { from, to, actor, action, tenant, cursor, limit });
  }

  @Get('modules')
  @ApiOperation({ operationId: 'listAdminModules', summary: 'Compare configured modules with the running registry' })
  modules() {
    return this.console.modules();
  }
}
