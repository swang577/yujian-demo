import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CreateReviewDto, PatchReviewDto, createReviewSchema, patchReviewSchema } from './reviews.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('reviews')
@Controller('v1/reviews')
export class ReviewsController {
  constructor(@Inject(ReviewsService) private readonly reviews: ReviewsService) {}

  @Get('targets/:targetType/:targetId')
  @Public()
  @OptionalAuth()
  @ApiOperation({ operationId: 'listReviews', summary: 'Published reviews for a target. similarToMe keeps level within one band and the caller weapon.' })
  @ApiQuery({ name: 'similarToMe', required: false })
  @ApiQuery({ name: 'sort', required: false, description: 'helpful or recent' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  list(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Param('targetType') targetType: string,
    @Param('targetId') targetId: string,
    @Query('similarToMe') similarToMe?: string,
    @Query('sort') sort?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.reviews.list(targetType, targetId, { similarToMe, sort, cursor, limit }, user);
  }

  @Get('targets/:targetType/:targetId/summary')
  @Public()
  @ApiOperation({ operationId: 'summarizeReviews', summary: 'Average, count, and star distribution from published reviews only.' })
  summary(@Param('targetType') targetType: string, @Param('targetId') targetId: string) {
    return this.reviews.summary(targetType, targetId);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'createReview', summary: 'Create one review for a target. Phone-verified accounts are moderated like community posts.' })
  @ApiBody({ schema: openApiSchema(createReviewSchema) })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateReviewDto) {
    return this.reviews.create(user, body);
  }

  @Patch(':reviewId')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'updateReview', summary: 'Edit a published review within 7 days of published_at. The edit is moderated again.' })
  @ApiBody({ schema: openApiSchema(patchReviewSchema) })
  update(@CurrentUser() user: AuthenticatedUser, @Param('reviewId') reviewId: string, @Body() body: PatchReviewDto) {
    return this.reviews.update(user, reviewId, body);
  }

  @Delete(':reviewId')
  @ApiBearerAuth()
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteReview', summary: 'Author removes an unpublished review. Moderators remove a published review.' })
  @ApiNoContentResponse()
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('reviewId') reviewId: string): Promise<void> {
    await this.reviews.remove(user, reviewId);
  }
}
