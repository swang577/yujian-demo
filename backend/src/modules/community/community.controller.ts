import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth, Public, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import {
  CreateCommentDto,
  CreatePostDto,
  CreateReportDto,
  createCommentSchema,
  createPostSchema,
  createReportSchema,
} from './community.dto';
import { CommunityService } from './community.service';

@ApiTags('community')
@Controller('v1/community')
export class CommunityController {
  constructor(@Inject(CommunityService) private readonly community: CommunityService) {}

  @Get('feed')
  @Public()
  @OptionalAuth()
  @ApiOperation({ operationId: 'listCommunityFeed', summary: 'Chronological published feed. Pins come first when sportId is set.' })
  @ApiQuery({ name: 'sportId', required: false })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  feed(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query('sportId') sportId?: string,
    @Query('type') type?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.community.feed({ sportId, type, cursor, limit }, user);
  }

  @Get('posts')
  @Public()
  @OptionalAuth()
  @ApiOperation({ operationId: 'listCommunityPostsByLink', summary: 'Published posts that link to a target such as a gear product.' })
  @ApiQuery({ name: 'linkTargetType', required: true })
  @ApiQuery({ name: 'linkTargetId', required: true })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  related(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Query('linkTargetType') linkTargetType?: string,
    @Query('linkTargetId') linkTargetId?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.community.related({ linkTargetType, linkTargetId, cursor, limit }, user);
  }

  @Get('posts/:postId')
  @Public()
  @OptionalAuth()
  @ApiOperation({ operationId: 'getCommunityPost', summary: 'Post detail with resolved links. Pending posts are visible to the author and moderators.' })
  detail(@CurrentUser() user: AuthenticatedUser | undefined, @Param('postId') postId: string) {
    return this.community.detail(postId, user);
  }

  @Post('posts')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'createCommunityPost', summary: 'Create a post. Phone-verified accounts are moderated and published when text and images pass.' })
  @ApiBody({ schema: openApiSchema(createPostSchema) })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreatePostDto) {
    return this.community.create(user, body);
  }

  @Delete('posts/:postId')
  @ApiBearerAuth()
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteCommunityPost', summary: 'Author soft-deletes a draft. Moderators remove a published post.' })
  @ApiNoContentResponse()
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('postId') postId: string): Promise<void> {
    await this.community.remove(user, postId);
  }

  @Post('posts/:postId/comments')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'createCommunityComment', summary: 'Comment on a published post. Replies deeper than two levels attach to the root comment.' })
  @ApiBody({ schema: openApiSchema(createCommentSchema) })
  comment(@CurrentUser() user: AuthenticatedUser, @Param('postId') postId: string, @Body() body: CreateCommentDto) {
    return this.community.comment(user, postId, body);
  }

  @Post('posts/:postId/like')
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({ operationId: 'toggleCommunityLike', summary: 'Toggle a like on a published post.' })
  like(@CurrentUser() user: AuthenticatedUser, @Param('postId') postId: string) {
    return this.community.like(user, postId);
  }

  @Post('posts/:postId/save')
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({ operationId: 'toggleCommunitySave', summary: 'Toggle a save on a published post.' })
  save(@CurrentUser() user: AuthenticatedUser, @Param('postId') postId: string) {
    return this.community.save(user, postId);
  }

  @Post('reports')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'createCommunityReport', summary: 'Report a post or comment. The report enters the moderation queue.' })
  @ApiBody({ schema: openApiSchema(createReportSchema) })
  report(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateReportDto) {
    return this.community.report(user, body);
  }
}
