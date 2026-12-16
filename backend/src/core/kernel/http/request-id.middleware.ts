import type { NextFunction, Request, Response } from 'express';
import { enterRequestContext } from './request-context';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = enterRequestContext({
    requestIdHeader: req.header('x-request-id'),
    acceptLanguage: req.header('accept-language'),
    ip: req.ip || req.socket.remoteAddress,
  });
  res.setHeader('x-request-id', requestId);
  (req as Request & { id?: string }).id = requestId;
  next();
}
