import { Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy/tenancy.module';
import { MediaAdminController } from './media-admin.controller';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

@Module({
  imports: [TenancyModule],
  controllers: [MediaController, MediaAdminController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MediaModule {}
