import { Module } from '@nestjs/common';
import { GearCatalogAdminController } from './gear-catalog.admin.controller';
import { GearCatalogController } from './gear-catalog.controller';
import { GearCatalogService } from './gear-catalog.service';

@Module({
  controllers: [GearCatalogController, GearCatalogAdminController],
  providers: [GearCatalogService],
})
export class GearCatalogModule {}
