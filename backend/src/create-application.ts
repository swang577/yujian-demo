import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';
import type { Env } from './core/config/env';

export async function createApplication(env: Env): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(env), { bufferLogs: true, bodyParser: false });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  configureApp(app, env);
  return app;
}
