import { routePost } from '@/lib/client-api';
import type { ApiResult } from '@/lib/api-result';

export const requestCode = (phone: string): Promise<ApiResult<{ ok: true }>> => routePost('/api/auth/request-code', { phone });
export const verifyCode = (phone: string, code: string): Promise<ApiResult<{ ok: true }>> => routePost('/api/auth/verify', { phone, code });
export const logout = (): Promise<ApiResult<{ ok: true }>> => routePost('/api/auth/logout', {});
