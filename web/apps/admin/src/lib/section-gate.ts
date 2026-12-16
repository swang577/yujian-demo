import { EMPTY_CAPABILITIES, isModuleEnabled } from '@aiyundong/module-sdk';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { adminGet, upstream, type UpstreamResult } from './admin-api';
import { getCapabilities } from './capabilities';
import { CURRENT_PATH_HEADER } from './cookies';
import { isSessionEnded, sessionEndReason } from './error-messages';
import { readLocale } from './locale';
import { loginUrl } from './login-url';
import { adminSections, type AdminSection } from './nav';
import { canSeeSection } from './roles';
import { readAccessToken, readSession } from './session';

async function toLogin(code: string): Promise<never> {
  redirect(loginUrl(sessionEndReason(code), (await headers()).get(CURRENT_PATH_HEADER)));
}

export function isAdminPath(path: string): boolean {
  return /^\/v1\/(?:[^/?]+\/)?admin\//.test(path);
}

/** Module gate (404), session (login) and the cosmetic role check, shared by every section page. */
export async function openSection(section: AdminSection) {
  const loaded = await getCapabilities();
  const capabilities = loaded.ok ? loaded.capabilities : EMPTY_CAPABILITIES;
  const entry = adminSections[section];
  if (!isModuleEnabled(entry.moduleId, capabilities)) notFound();
  const locale = await readLocale();
  const session = await readSession();
  const token = await readAccessToken();
  if (!session || !token) return toLogin('UNAUTHORIZED');

  /** Server-side read. A dead session goes to sign-in; other failures are returned for the page to show. */
  async function read<T = unknown>(path: string): Promise<UpstreamResult<T>> {
    // Public routes reject an admin-realm token (403 WRONG_AUTH_REALM), so they are read without one.
    const result = isAdminPath(path) ? await adminGet<T>(path, token!) : await upstream<T>(path);
    if (!result.ok && isSessionEnded(result.code)) return toLogin(result.code);
    return result;
  }

  return {
    locale,
    en: locale === 'en',
    title: entry.title[locale],
    roles: session.roles,
    allowed: canSeeSection(session.roles, section),
    capabilities,
    read,
  };
}
