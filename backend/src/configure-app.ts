import type { INestApplication } from '@nestjs/common';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import { ZodValidationPipe } from 'nestjs-zod';
import type { Env } from './core/config/env';
import { AllExceptionsFilter } from './core/kernel/http/all-exceptions.filter';
import { ipMatchesAllowlist, readClientIp } from './core/kernel/http/client-ip';
import { messageFor } from './core/kernel/http/messages';
import { currentLocale, currentRequestId } from './core/kernel/http/request-context';
import { requestIdMiddleware } from './core/kernel/http/request-id.middleware';
import { canonicalJson, createOpenApiDocument } from './core/kernel/openapi';

export function configureApp(app: INestApplication, env: Env): void {
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'font-src': ["'self'"],
          'style-src': ["'self'"],
        },
      },
    }),
  );
  app.enableCors({
    origin: env.CORS_ORIGINS.length > 0 ? [...env.CORS_ORIGINS] : false,
    credentials: true,
  });
  app.use(requestIdMiddleware);
  app.use(adminIpAllowlist(env));
  // Alipay posts its callback as a form; the signature is checked over the bytes as sent.
  app.use(
    ['/v1/commerce/webhooks/alipay', '/v1/webhooks/payments/alipay'],
    express.urlencoded({
      extended: false,
      limit: '64kb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.useGlobalPipes(new ZodValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  const document = canonicalJson(createOpenApiDocument(app));
  app.getHttpAdapter().get('/openapi.json', (_req: Request, res: Response) => {
    res.status(200).type('application/json; charset=utf-8').send(document);
  });
}

function adminIpAllowlist(env: Env) {
  return (req: Request, res: Response, next: () => void): void => {
    if (env.APP_ENV !== 'production') {
      next();
      return;
    }
    const path = (req.originalUrl || req.url || req.path || '').split('?')[0] ?? '';
    if (path !== '/v1/admin' && !path.startsWith('/v1/admin/')) {
      next();
      return;
    }
    const ip = readClientIp(env.ADMIN_CLIENT_IP_HEADER, req.header(env.ADMIN_CLIENT_IP_HEADER));
    if (ipMatchesAllowlist(ip, env.ADMIN_IP_ALLOWLIST)) {
      next();
      return;
    }
    res.status(403).json({
      error: {
        code: 'IP_NOT_ALLOWED',
        message: messageFor('IP_NOT_ALLOWED', currentLocale()) ?? 'IP_NOT_ALLOWED',
        requestId: currentRequestId(),
      },
    });
  };
}
