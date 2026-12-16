import { Module } from '@nestjs/common';
import { GearRatingsAdminController } from './gear-ratings.admin.controller';
import { GearRatingsController } from './gear-ratings.controller';
import { GearRatingsService } from './gear-ratings.service';

@Module({
  controllers: [GearRatingsController, GearRatingsAdminController],
  providers: [GearRatingsService],
})
export class GearRatingsModule {}
