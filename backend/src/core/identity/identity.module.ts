import { Module } from '@nestjs/common';
import { ConsentModule } from '../consent/consent.module';
import { IdentityAdminController } from './identity-admin.controller';
import { IdentityController } from './identity.controller';
import { AccountDeletionJob } from './account-deletion.job';
import { IdentityService } from './identity.service';

@Module({
  imports: [ConsentModule],
  controllers: [IdentityController, IdentityAdminController],
  providers: [IdentityService, AccountDeletionJob],
  exports: [IdentityService],
})
export class IdentityModule {}
