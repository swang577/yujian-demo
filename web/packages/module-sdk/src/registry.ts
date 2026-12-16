import type { WebModule } from './types';

const registry: WebModule[] = [];

export function registerModule(module: WebModule): void {
  const index = registry.findIndex((item) => item.id === module.id);
  if (index >= 0) {
    registry[index] = module;
    return;
  }
  registry.push(module);
}

export function listModules(): readonly WebModule[] {
  return registry;
}

export function resetRegistry(): void {
  registry.length = 0;
}
