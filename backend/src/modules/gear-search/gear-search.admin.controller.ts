import { Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { reindexResponseSchema } from './gear-search.policy';
import { GearSearchService } from './gear-search.service';

@ApiTags('gear-search')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/gear-search/admin')
export class GearSearchAdminController {
  constructor(@Inject(GearSearchService) private readonly searchApi: GearSearchService) {}

  @Post('reindex')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'reindexGearSearch',
    summary: 'Rebuild published gear search documents. Allowed only when APP_ENV is local or sandbox.',
  })
  @ApiOkResponse({ schema: openApiSchema(reindexResponseSchema) })
  reindex(@CurrentUser() user: AuthenticatedUser) {
    return this.searchApi.reindexAll(user.id);
  }
}
