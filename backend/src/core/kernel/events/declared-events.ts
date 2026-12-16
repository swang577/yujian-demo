import type { EventHandler } from './dispatch';
import type { RegisteredModule } from '../registry';

export function assertDeclaredPublish(modules: readonly RegisteredModule[], name: string): void {
  const declared = modules.some((mod) => mod.manifest.publishes.includes(name));
  if (!declared) throw new Error(`Event "${name}" is not declared in any enabled module publishes list`);
}

export function assertDeclaredSubscribe(modules: readonly RegisteredModule[], handler: EventHandler): void {
  const owner = modules.find((mod) => mod.manifest.id === handler.moduleId);
  if (!owner) throw new Error(`Unknown subscriber module "${handler.moduleId}"`);
  if (!owner.manifest.subscribes.includes(handler.event)) {
    throw new Error(`Module "${handler.moduleId}" subscribes to undeclared event "${handler.event}"`);
  }
}
