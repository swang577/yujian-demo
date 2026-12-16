import { adminGet, type UpstreamResult } from './admin-api';
import { isSessionEnded } from './error-messages';

export type Tile<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'hidden' }
  | { kind: 'error' }
  | { kind: 'ended'; code: string };

export type MerchantCount = { count: number; capped: boolean };
export type AuditRow = { id: string; action: string; actorType: string; targetType: string; createdAt: string };
export type FlagRow = { key: string; enabled: boolean };

export type Dashboard = {
  submitted: Tile<MerchantCount>;
  verified: Tile<MerchantCount>;
  suspended: Tile<MerchantCount>;
  modules: Tile<{ running: number; total: number; requiresRestart: boolean }>;
  flags: Tile<{ enabled: number; total: number; flags: FlagRow[] }>;
  audit: Tile<AuditRow[]>;
};

type Fetcher = (path: string, token: string) => Promise<UpstreamResult>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function tile<T>(
  fetcher: Fetcher,
  path: string,
  token: string,
  map: (data: unknown) => T | null,
): Promise<Tile<T>> {
  const result = await fetcher(path, token);
  if (!result.ok) {
    if (isSessionEnded(result.code)) return { kind: 'ended', code: result.code };
    if (result.status === 403 && result.code === 'FORBIDDEN') return { kind: 'hidden' };
    return { kind: 'error' };
  }
  const value = map(result.data);
  return value === null ? { kind: 'error' } : { kind: 'ok', value };
}

export function mapMerchants(data: unknown): MerchantCount | null {
  if (!isRecord(data) || !Array.isArray(data.items)) return null;
  return { count: data.items.length, capped: data.nextCursor != null };
}

export function mapModules(data: unknown) {
  if (!isRecord(data) || !Array.isArray(data.running) || !Array.isArray(data.modules)) return null;
  return { running: data.running.length, total: data.modules.length, requiresRestart: data.requiresRestart === true };
}

export function mapFlags(data: unknown) {
  if (!isRecord(data) || !Array.isArray(data.flags)) return null;
  const flags: FlagRow[] = [];
  for (const item of data.flags) {
    if (!isRecord(item) || typeof item.key !== 'string' || typeof item.enabled !== 'boolean') return null;
    flags.push({ key: item.key, enabled: item.enabled });
  }
  return { enabled: flags.filter((flag) => flag.enabled).length, total: flags.length, flags };
}

export function mapAudit(data: unknown): AuditRow[] | null {
  if (!isRecord(data) || !Array.isArray(data.entries)) return null;
  const rows: AuditRow[] = [];
  for (const item of data.entries) {
    if (!isRecord(item) || typeof item.action !== 'string' || typeof item.createdAt !== 'string') return null;
    rows.push({
      id: String(item.id ?? ''),
      action: item.action,
      actorType: typeof item.actorType === 'string' ? item.actorType : '',
      targetType: typeof item.targetType === 'string' ? item.targetType : '',
      createdAt: item.createdAt,
    });
  }
  return rows; // metadata is deliberately dropped
}

export async function loadDashboard(token: string, fetcher: Fetcher = adminGet): Promise<Dashboard> {
  const onboarding = (status: string) => `/v1/admin/tenants/onboarding?status=${status}&limit=100`;
  const [submitted, verified, suspended, modules, flags, audit] = await Promise.all([
    tile(fetcher, onboarding('submitted'), token, mapMerchants),
    tile(fetcher, onboarding('verified'), token, mapMerchants),
    tile(fetcher, onboarding('suspended'), token, mapMerchants),
    tile(fetcher, '/v1/admin/modules', token, mapModules),
    tile(fetcher, '/v1/admin/feature-flags', token, mapFlags),
    tile(fetcher, '/v1/admin/audit-log?limit=8', token, mapAudit),
  ]);
  return { submitted, verified, suspended, modules, flags, audit };
}

/** First "sign in again" code among the tiles, if any. */
export function endedCode(dashboard: Dashboard): string | null {
  for (const item of Object.values(dashboard)) {
    if ((item as Tile<unknown>).kind === 'ended') return (item as { code: string }).code;
  }
  return null;
}

export const AUDIT_LABELS: Record<string, { 'zh-CN': string; en: string }> = {
  'identity.login_success': { 'zh-CN': '用户登录成功', en: 'User signed in' },
  'admin.bootstrap_super_admin': { 'zh-CN': '创建首位超级管理员', en: 'First super admin created' },
  'admin.tenant_verification_completed': { 'zh-CN': '商户审核完成', en: 'Merchant review completed' },
  'admin.pii_revealed': { 'zh-CN': '查看手机号', en: 'Phone number revealed' },
};
