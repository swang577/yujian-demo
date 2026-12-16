import { Module } from '@nestjs/common';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminConsoleController } from './admin-console.controller';
import { AdminConsoleService } from './admin-console.service';
import { AdminVenuesController } from './admin-venues.controller';
import { AdminVenuesService } from './admin-venues.service';
import { IdentityModule } from '../identity/identity.module';
import { TenancyModule } from '../tenancy/tenancy.module';

@Module({
  imports: [IdentityModule, TenancyModule],
  controllers: [AdminAuthController, AdminConsoleController, AdminVenuesController],
  providers: [AdminAuthService, AdminConsoleService, AdminVenuesService],
  exports: [AdminAuthService],
})
export class AdminModule {}
