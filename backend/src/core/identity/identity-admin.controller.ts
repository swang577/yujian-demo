import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../kernel/auth/decorators';
import { openApiSchema } from '../kernel/http/openapi-schema';
import { IdentityService, PLATFORM_ROLES, type PlatformRole } from './identity.service';

const assignRoleSchema = z
  .object({
    userId: z.uuid(),
    role: z.enum(PLATFORM_ROLES),
  })
  .strict();

class AssignRoleDto extends createZodDto(assignRoleSchema) {}

@ApiTags('identity')
@ApiBearerAuth()
@Roles('super_admin', 'ops')
@AllowPendingConsent()
@Controller('v1/admin/identity')
export class IdentityAdminController {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  @Post('roles')
  @HttpCode(200)
  @ApiOperation({ operationId: 'assignPlatformRole', summary: 'Grant a platform role' })
  @ApiBody({ schema: openApiSchema(assignRoleSchema) })
  @ApiOkResponse({ schema: openApiSchema(z.object({ userId: z.uuid(), roles: z.array(z.string()) })) })
  assign(@CurrentUser() user: AuthenticatedUser, @Body() body: AssignRoleDto) {
    return this.identity.assignRole(user.id, body.userId, body.role as PlatformRole);
  }
}
