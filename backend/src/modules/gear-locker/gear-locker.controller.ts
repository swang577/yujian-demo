import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { openApiSchema } from '../../core/kernel/http/openapi-schema';
import { CreateItemDto, createItemSchema, PatchItemDto, patchItemSchema } from './gear-locker.dto';
import { GearLockerService } from './gear-locker.service';

@ApiTags('gear-locker')
@ApiBearerAuth()
@Controller('v1/gear-locker')
export class GearLockerController {
  constructor(@Inject(GearLockerService) private readonly locker: GearLockerService) {}

  @Get('members/:memberId/items')
  @ApiOperation({ operationId: 'listLockerItems', summary: 'List active gear locker items for a household member' })
  list(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string) {
    return this.locker.list(user, memberId);
  }

  @Post('members/:memberId/items')
  @ApiOperation({ operationId: 'createLockerItem', summary: 'Add a manual gear locker item for a household member' })
  @ApiBody({ schema: openApiSchema(createItemSchema) })
  create(@CurrentUser() user: AuthenticatedUser, @Param('memberId') memberId: string, @Body() body: CreateItemDto) {
    return this.locker.create(user, memberId, body);
  }

  @Patch('items/:itemId')
  @ApiOperation({ operationId: 'patchLockerItem', summary: 'Update a manual or ordered gear locker item' })
  @ApiBody({ schema: openApiSchema(patchItemSchema) })
  patch(@CurrentUser() user: AuthenticatedUser, @Param('itemId') itemId: string, @Body() body: PatchItemDto) {
    return this.locker.patch(user, itemId, body);
  }

  @Delete('items/:itemId')
  @HttpCode(204)
  @ApiOperation({ operationId: 'deleteLockerItem', summary: 'Archive a gear locker item' })
  @ApiNoContentResponse()
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('itemId') itemId: string): Promise<void> {
    await this.locker.archive(user, itemId);
  }
}
