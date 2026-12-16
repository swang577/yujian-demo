import { OPEN_SPORTS } from '../sports/open-sports';

export interface CapabilityModule {
  id: string;
  version: string;
}

export interface CapabilitiesResponse {
  modules: CapabilityModule[];
  sports: readonly { id: string; open: boolean }[];
}

export function buildCapabilities(
  modules: readonly CapabilityModule[],
  sports: readonly { id: string; open: boolean }[] = OPEN_SPORTS,
): CapabilitiesResponse {
  return {
    modules: modules.map((mod) => ({ id: mod.id, version: mod.version })),
    sports,
  };
}
