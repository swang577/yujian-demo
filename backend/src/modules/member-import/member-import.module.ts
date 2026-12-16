import { Module } from '@nestjs/common';
import { IdentityModule } from '../../core/identity/identity.module';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { MemberCardModule } from '../member-card/member-card.module';
import { PackagesModule } from '../packages/packages.module';
import { MemberImportController } from './member-import.controller';
import { MemberImportService } from './member-import.service';

@Module({
  imports: [TenancyModule, IdentityModule, PackagesModule, MemberCardModule],
  controllers: [MemberImportController],
  providers: [MemberImportService, TenantScopedGuard],
})
export class MemberImportModule {}
