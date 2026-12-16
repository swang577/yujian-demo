import {
  applyDecorators,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../kernel/auth/decorators';
import { ApiException } from '../kernel/http/api.exception';
import { TenancyService } from './tenancy.service';
import type { StaffRole, TenantContext } from './tenancy.types';

export const TENANT_SCOPED = 'ayd:tenant-scoped';
export const TenantScoped = () => SetMetadata(TENANT_SCOPED, true);

export const TENANT_ROLES = 'ayd:tenant-roles';
export const TenantRoles = (...roles: StaffRole[]) => SetMetadata(TENANT_ROLES, roles);

export function MerchantAccess(...roles: StaffRole[]) {
  const header = ApiHeader({ name: 'X-Tenant-Id', required: true });
  if (roles.length === 0) return applyDecorators(TenantScoped(), header);
  return applyDecorators(TenantScoped(), TenantRoles(...roles), header);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type TenantRequest = Request & { user?: AuthenticatedUser; tenant?: TenantContext };

export const CurrentTenant = createParamDecorator((_data: unknown, ctx: ExecutionContext): TenantContext => {
  const request = ctx.switchToHttp().getRequest<TenantRequest>();
  if (!request.tenant) throw new ApiException(500, 'INTERNAL_ERROR');
  return request.tenant;
});

@Injectable()
export class TenantScopedGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scoped = this.reflector.getAllAndOverride<boolean>(TENANT_SCOPED, [context.getHandler(), context.getClass()]);
    if (!scoped) return true;
    const request = context.switchToHttp().getRequest<TenantRequest>();
    const user = request.user;
    if (!user) throw new ApiException(401, 'UNAUTHORIZED');
    const header = request.header('x-tenant-id')?.trim() ?? '';
    if (!UUID_RE.test(header)) throw new ApiException(400, 'INVALID_TENANT_HEADER');
    const pathTenant = request.params.tenantId;
    if (typeof pathTenant === 'string' && pathTenant !== header) throw new ApiException(400, 'INVALID_TENANT_HEADER');
    const membership = await this.tenancy.resolveMembership(user.id, header);
    if (!membership) throw new ApiException(403, 'NOT_TENANT_MEMBER');
    const roles = this.reflector.getAllAndOverride<StaffRole[]>(TENANT_ROLES, [context.getHandler(), context.getClass()]);
    if (roles && roles.length > 0 && !roles.includes(membership.role)) throw new ApiException(403, 'FORBIDDEN');
    request.tenant = membership;
    return true;
  }
}
