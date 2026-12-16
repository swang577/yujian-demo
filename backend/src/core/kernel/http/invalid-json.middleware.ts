import type { NextFunction, Request, Response } from 'express';
import { resolveLocale, messageFor } from './messages';
import { currentLocale, currentRequestId } from './request-context';

interface ParseError extends SyntaxError {
  status?: number;
  type?: string;
}

export function isJsonParseError(error: unknown): error is ParseError {
  if (!(error instanceof SyntaxError)) return false;
  const parsed = error as ParseError;
  return parsed.type === 'entity.parse.failed' || parsed.status === 400;
}

export function invalidJsonMiddleware(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (!isJsonParseError(error)) {
    next(error);
    return;
  }
  const headerLocale = resolveLocale(req.header('accept-language'));
  const locale = currentLocale() === 'zh-CN' && headerLocale === 'en' ? 'en' : currentLocale();
  const fromRequest = (req as Request & { id?: string }).id;
  const requestId = currentRequestId() !== 'unknown' ? currentRequestId() : fromRequest || 'unknown';
  res.status(400).json({
    error: {
      code: 'VALIDATION_FAILED',
      message: messageFor('VALIDATION_FAILED', locale) ?? 'Request validation failed',
      requestId,
    },
  });
}
