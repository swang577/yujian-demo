import { type DynamicModule, Global, Module } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS, KERNEL_DB, PG_POOL, RESOLVED_MODULES } from '../config/tokens';
import { AuditLogService } from './audit/audit-log.service';
import { databaseProviders } from './db/database';
import { EventBus } from './events/event-bus';
import { OutboxRelay } from './events/outbox-relay';
import { ExtensionRegistry } from './extension-points';
import { FeatureFlagsController } from './flags/feature-flags.controller';
import { FeatureFlagsService } from './flags/feature-flags.service';
import { CapabilitiesController } from './capabilities.controller';
import { HealthController } from './health.controller';
import { JsonErrorMiddleware } from './http/json-error.middleware';
import { RateLimiter } from './http/rate-limiter';
import { RetentionService } from './jobs/retention.service';
import { ModuleSnapshotService } from './modules/module-snapshot.service';
import type { RegisteredModule } from './registry';

@Global()
@Module({})
export class KernelModule {
  static register(resolved: readonly RegisteredModule[], redis: Redis): DynamicModule {
    return {
      module: KernelModule,
      controllers: [HealthController, CapabilitiesController, FeatureFlagsController],
      providers: [
        { provide: RESOLVED_MODULES, useValue: resolved },
        { provide: REDIS, useValue: redis },
        ...databaseProviders,
        EventBus,
        OutboxRelay,
        ExtensionRegistry,
        AuditLogService,
        JsonErrorMiddleware,
        RateLimiter,
        FeatureFlagsService,
        ModuleSnapshotService,
        RetentionService,
      ],
      exports: [RESOLVED_MODULES, PG_POOL, KERNEL_DB, REDIS, EventBus, ExtensionRegistry, AuditLogService, RateLimiter, FeatureFlagsService],
    };
  }
}
