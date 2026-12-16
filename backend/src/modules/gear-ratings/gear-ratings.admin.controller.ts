import { Body, Controller, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowPendingConsent, CurrentUser, Roles, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { ReplaceScoresDto, replaceScoresSchema } from './gear-ratings.dto';
import { GearRatingsService } from './gear-ratings.service';

@ApiTags('gear-ratings')
@ApiBearerAuth()
@AllowPendingConsent()
@Roles('super_admin', 'ops')
@Controller('v1/gear-ratings/admin')
export class GearRatingsAdminController {
  constructor(@Inject(GearRatingsService) private readonly ratings: GearRatingsService) {}

  @Put('products/:productId')
  @ApiOperation({ summary: 'Replace draft radar scores for a product' })
  @ApiBody({ schema: openApiSchema(replaceScoresSchema) })
  replace(@CurrentUser() user: AuthenticatedUser, @Param('productId') productId: string, @Body() body: ReplaceScoresDto) {
    return this.ratings.replaceScores(user.id, productId, body);
  }

  @Post('products/:productId/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish radar scores' })
  publish(@CurrentUser() user: AuthenticatedUser, @Param('productId') productId: string) {
    return this.ratings.publish(user.id, productId);
  }
}
