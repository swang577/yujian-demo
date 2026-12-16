import { Module } from '@nestjs/common';
import { SportsAdminController, SportsController } from './sports.controller';
import { SportsService } from './sports.service';

@Module({
  controllers: [SportsController, SportsAdminController],
  providers: [SportsService],
  exports: [SportsService],
})
export class SportsModule {}
