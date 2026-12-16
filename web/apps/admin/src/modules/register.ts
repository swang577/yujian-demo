import { listModules, registerModule } from '@aiyundong/module-sdk';
import { consoleSectionModules } from '@/lib/nav';

const modules = consoleSectionModules();
const ids = new Set(modules.map((module) => module.id));

export function ensureAdminModules(): void {
  const present = new Set(listModules().map((module) => module.id));
  if ([...ids].every((id) => present.has(id))) {
    return;
  }
  for (const module of modules) {
    registerModule(module);
  }
}

export function adminModules() {
  ensureAdminModules();
  return listModules().filter((module) => ids.has(module.id));
}
