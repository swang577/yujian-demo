import { Global, Module } from '@nestjs/common';
import { FIELD_ENCRYPTION } from '../../ports/tokens';
import { ConsentAdminController, ConsentController } from './consent.controller';
import { DeviceDataPurgeJob } from './device-data-purge.job';
import { ConsentService } from './consent.service';
import { DeletionBridge } from './deletion-bridge';
import { FieldEncryptionService } from './field-encryption.service';

@Global()
@Module({
  controllers: [ConsentController, ConsentAdminController],
  providers: [
    ConsentService,
    FieldEncryptionService,
    DeletionBridge,
    DeviceDataPurgeJob,
    { provide: FIELD_ENCRYPTION, useExisting: FieldEncryptionService },
  ],
  exports: [FIELD_ENCRYPTION, FieldEncryptionService, ConsentService, DeletionBridge],
})
export class ConsentModule {}
