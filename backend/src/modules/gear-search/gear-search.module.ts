import { Module } from '@nestjs/common';
import { GearSearchAdminController } from './gear-search.admin.controller';
import { GearSearchController } from './gear-search.controller';
import { GearSearchService } from './gear-search.service';

@Module({
  controllers: [GearSearchController, GearSearchAdminController],
  providers: [GearSearchService],
})
export class GearSearchModule {}
