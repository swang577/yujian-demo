import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ALLOW_PENDING_CONSENT, IS_PUBLIC, type AuthenticatedUser } from '../kernel/auth/decorators';
import { ApiException } from '../kernel/http/api.exception';
import { ConsentService } from './consent.service';

@Injectable()
export class ConsentRequiredGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ConsentService) private readonly consent: ConsentService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_CONSENT, [context.getHandler(), context.getClass()]);
    if (allowed) return true;
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    if (!request.user || request.user.realm === 'admin') return true;
    const pending = await this.consent.pendingMaterial(request.user.id);
    if (pending.length > 0) throw new ApiException(403, 'CONSENT_REQUIRED');
    return true;
  }
}
