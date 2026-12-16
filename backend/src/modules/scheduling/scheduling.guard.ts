import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { Env } from '../../core/config/env';
import { ENV } from '../../core/config/tokens';
import { ApiException } from '../../core/kernel/http/api.exception';
import { serviceTokenMatches } from './scheduling.policy';

export const INTERNAL_SERVICE_TOKEN_HEADER = 'x-internal-service-token';

@Injectable()
export class InternalServiceGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const authorization = request.header('authorization')?.trim() ?? '';
    if (authorization.length > 0) throw new ApiException(401, 'UNAUTHORIZED');
    const provided = request.header(INTERNAL_SERVICE_TOKEN_HEADER) ?? '';
    if (!serviceTokenMatches(this.env.INTERNAL_SERVICE_TOKEN, provided)) throw new ApiException(401, 'UNAUTHORIZED');
    return true;
  }
}
