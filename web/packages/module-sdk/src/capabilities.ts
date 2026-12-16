import type { Capabilities } from './types';

export const EMPTY_CAPABILITIES: Capabilities = { modules: [], sports: [] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isCapabilities(value: unknown): value is Capabilities {
  if (!isRecord(value) || !Array.isArray(value.modules) || !Array.isArray(value.sports)) {
    return false;
  }
  const modulesOk = value.modules.every(
    (item) => isRecord(item) && typeof item.id === 'string' && typeof item.version === 'string',
  );
  const sportsOk = value.sports.every(
    (item) => isRecord(item) && typeof item.id === 'string' && typeof item.open === 'boolean',
  );
  return modulesOk && sportsOk;
}

export async function fetchCapabilities(baseUrl: string, signal?: AbortSignal): Promise<Capabilities> {
  const root = baseUrl.replace(/\/$/, '');
  const response = await fetch(`${root}/v1/capabilities`, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal,
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`capabilities ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!isCapabilities(payload)) {
    throw new Error('capabilities malformed');
  }
  return payload;
}

export type CapabilitiesLoad = { ok: true; capabilities: Capabilities } | { ok: false };

export async function loadCapabilities(baseUrl: string): Promise<CapabilitiesLoad> {
  try {
    return { ok: true, capabilities: await fetchCapabilities(baseUrl) };
  } catch {
    return { ok: false };
  }
}

export async function readCapabilities(baseUrl: string): Promise<Capabilities> {
  const loaded = await loadCapabilities(baseUrl);
  return loaded.ok ? loaded.capabilities : EMPTY_CAPABILITIES;
}
