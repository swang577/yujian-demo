import { isTrunkModule } from './trunk';
import type { Capabilities, WebModule, WebNavItem, WebWidget } from './types';

export function isModuleEnabled(id: string, capabilities: Capabilities): boolean {
  if (isTrunkModule(id)) {
    return true;
  }
  return capabilities.modules.some((module) => module.id === id);
}

export type GatedNavItem = WebNavItem & { moduleId: string };

export function visibleNav(modules: readonly WebModule[], capabilities: Capabilities): GatedNavItem[] {
  return modules
    .filter((module) => isModuleEnabled(module.id, capabilities))
    .flatMap((module) => (module.nav ?? []).map((item) => ({ ...item, moduleId: module.id })));
}

export function visibleWidgets(modules: readonly WebModule[], capabilities: Capabilities): WebWidget[] {
  return modules
    .filter((module) => isModuleEnabled(module.id, capabilities))
    .flatMap((module) => module.widgets ?? []);
}

export function gateByModule<T extends { moduleId: string }>(items: readonly T[], capabilities: Capabilities): T[] {
  return items.filter((item) => isModuleEnabled(item.moduleId, capabilities));
}

export function findModuleRoute(modules: readonly WebModule[], path: string) {
  for (const module of modules) {
    const route = module.routes?.find((item) => item.path === path);
    if (route) {
      return { module, route };
    }
  }
  return undefined;
}
