import { Module } from '@nestjs/common';
import { TenantScopedGuard } from '../../core/tenancy/tenancy.guard';
import { TenancyModule } from '../../core/tenancy/tenancy.module';
import { PackagesController } from './packages.controller';
import { PackagesMerchantController } from './packages.merchant.controller';
import { PackagePurchaseLineProvider } from './packages.provider';
import { PackagesService } from './packages.service';

@Module({
  imports: [TenancyModule],
  controllers: [PackagesController, PackagesMerchantController],
  providers: [PackagesService, PackagePurchaseLineProvider, TenantScopedGuard],
  exports: [PackagesService],
})
export class PackagesModule {}
