import { Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { reindexResponseSchema } from './ai-advisor.dto';
import { AiAdvisorService } from './ai-advisor.service';

@ApiTags('ai-advisor')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/ai-advisor/admin')
export class AiAdvisorAdminController {
  constructor(@Inject(AiAdvisorService) private readonly advisor: AiAdvisorService) {}

  @Post('reindex')
  @HttpCode(200)
  @ApiOperation({ operationId: 'reindexAdvisorCatalog', summary: 'Rebuild embeddings for every published gear product' })
  @ApiOkResponse({ schema: openApiSchema(reindexResponseSchema) })
  reindex(@CurrentUser() user: AuthenticatedUser) {
    return this.advisor.reindexAll(user.id);
  }
}
