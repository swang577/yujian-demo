import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { Env } from './env';
import { ENV } from './tokens';

@Global()
@Module({})
export class AppConfigModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppConfigModule,
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
