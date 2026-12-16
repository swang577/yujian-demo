import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { NotImplementedError } from '../../../ports/not-implemented.error';
import { ApiException } from './api.exception';
import { isJsonParseError } from './invalid-json.middleware';
import { messageFor } from './messages';
import { currentLocale, currentRequestId } from './request-context';

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  501: 'NOT_IMPLEMENTED',
};

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    requestId: string;
    category?: string;
  };
}

export function mapException(exception: unknown): { status: number; code: string; message: string; category?: string } {
  if (exception instanceof ApiException) {
    return { status: exception.getStatus(), code: exception.code, message: exception.code, category: exception.category };
  }
  if (isBodyParseError(exception)) {
    return { status: 400, code: 'VALIDATION_FAILED', message: 'Request validation failed' };
  }
  if (exception instanceof ZodValidationException) {
    return { status: 400, code: 'VALIDATION_FAILED', message: 'Request validation failed' };
  }
  if (exception instanceof NotImplementedError) {
    return { status: 501, code: exception.code, message: exception.message };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    if (typeof response === 'object' && response && 'code' in response) {
      const body = response as { code?: unknown; message?: unknown; category?: unknown };
      if (typeof body.code === 'string') {
        const message = Array.isArray(body.message)
          ? body.message.join('; ')
          : typeof body.message === 'string'
            ? body.message
            : exception.message;
        const category = 'category' in body && typeof body.category === 'string' ? body.category : undefined;
        return { status, code: body.code, message, category };
      }
    }
    const message = typeof response === 'string' ? response : exception.message;
    return { status, code: STATUS_CODES[status] ?? 'HTTP_ERROR', message };
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
}

function isBodyParseError(exception: unknown): boolean {
  if (isJsonParseError(exception)) return true;
  if (!(exception instanceof HttpException) || exception.getStatus() !== 400) return false;
  const typed = exception as HttpException & { type?: string };
  if (typed.type === 'entity.parse.failed') return true;
  const response = exception.getResponse();
  const text = typeof response === 'string' ? response : JSON.stringify(response);
  return text.includes('entity.parse.failed') || text.includes('Unexpected token') || exception.message.includes('JSON');
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const mapped = mapException(exception);
    if (mapped.status >= 500 && !(exception instanceof NotImplementedError)) {
      this.logger.error(mapped.code);
    }
    const response = host.switchToHttp().getResponse<Response>();
    const localized = messageFor(mapped.code, currentLocale());
    const body: ErrorEnvelope = {
      error: {
        code: mapped.code,
        message: localized ?? mapped.message,
        requestId: currentRequestId(),
        ...(mapped.category ? { category: mapped.category } : {}),
      },
    };
    response.status(mapped.status).json(body);
  }
}
