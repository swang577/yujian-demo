import { Module } from '@nestjs/common';
import { GearLockerController } from './gear-locker.controller';
import { GearLockerService } from './gear-locker.service';

@Module({
  controllers: [GearLockerController],
  providers: [GearLockerService],
})
export class GearLockerModule {}
