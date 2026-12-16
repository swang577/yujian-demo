import type { ModuleManifest } from './module-manifest';

export interface RegisteredModule {
  manifest: ModuleManifest;
  folder: string;
  kind: 'trunk' | 'addon';
}

export class ModuleResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModuleResolutionError';
  }
}

export function sortModules<T extends { manifest: ModuleManifest }>(modules: readonly T[]): T[] {
  const byId = new Map(modules.map((mod) => [mod.manifest.id, mod]));
  const indegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const mod of modules) {
    indegree.set(mod.manifest.id, 0);
    children.set(mod.manifest.id, []);
  }
  for (const mod of modules) {
    for (const requirement of mod.manifest.requires) {
      if (!byId.has(requirement)) continue;
      children.get(requirement)?.push(mod.manifest.id);
      indegree.set(mod.manifest.id, (indegree.get(mod.manifest.id) ?? 0) + 1);
    }
  }
  const queue = modules.filter((mod) => (indegree.get(mod.manifest.id) ?? 0) === 0).map((mod) => mod.manifest.id);
  const ordered: T[] = [];
  while (queue.length > 0) {
    const id = queue.shift();
    if (!id) break;
    const mod = byId.get(id);
    if (!mod) throw new ModuleResolutionError(`Missing module "${id}" during sort`);
    ordered.push(mod);
    for (const child of children.get(id) ?? []) {
      const next = (indegree.get(child) ?? 1) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (ordered.length !== modules.length) {
    throw new ModuleResolutionError('Module dependency cycle');
  }
  return ordered;
}

function assertManifestGraph(modules: readonly RegisteredModule[]): void {
  const ids = new Set(modules.map((mod) => mod.manifest.id));
  const problems: string[] = [];
  for (const mod of modules) {
    for (const requirement of mod.manifest.requires) {
      if (!ids.has(requirement)) {
        problems.push(`Module "${mod.manifest.id}" requires unknown module "${requirement}"`);
      }
    }
  }
  if (problems.length > 0) throw new ModuleResolutionError(problems.join('\n'));
  sortModules(modules);
}

export function descendantIds(modules: readonly RegisteredModule[], rootId: string): string[] {
  const result = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const mod of modules) {
      if (mod.manifest.id === rootId || result.has(mod.manifest.id)) continue;
      if (mod.manifest.requires.some((requirement) => requirement === rootId || result.has(requirement))) {
        result.add(mod.manifest.id);
        changed = true;
      }
    }
  }
  return [...result].sort();
}

export function resolveEnabledModules(input: {
  modules: readonly RegisteredModule[];
  enabledModules: string;
  appEnv: string;
}): RegisteredModule[] {
  const seen = new Set<string>();
  for (const mod of input.modules) {
    if (seen.has(mod.manifest.id)) {
      throw new ModuleResolutionError(`Duplicate module id "${mod.manifest.id}"`);
    }
    seen.add(mod.manifest.id);
  }
  assertManifestGraph(input.modules);
  const byId = new Map(input.modules.map((mod) => [mod.manifest.id, mod]));
  const trunk = input.modules.filter((mod) => mod.kind === 'trunk');
  const addons = input.modules.filter((mod) => mod.kind === 'addon');
  const requested = input.enabledModules.trim();
  const selected = new Set<string>();
  if (requested === 'all') {
    for (const addon of addons) {
      // Scaffold/demo add-ons (e.g. `_template`) must not ship when operators set ENABLED_MODULES=all in sandbox/staging/production.
      if (addon.manifest.excludeFromAll && input.appEnv !== 'local' && input.appEnv !== 'test') continue;
      selected.add(addon.manifest.id);
    }
  } else if (requested.length > 0) {
    for (const part of requested.split(',')) {
      const id = part.trim();
      if (!id) continue;
      const mod = byId.get(id);
      if (!mod) throw new ModuleResolutionError(`Unknown module "${id}" in ENABLED_MODULES`);
      if (mod.kind === 'trunk') {
        throw new ModuleResolutionError(`Trunk module "${id}" is always enabled`);
      }
      selected.add(id);
    }
  }
  const enabled = new Set<string>([...trunk.map((mod) => mod.manifest.id), ...selected]);
  const problems: string[] = [];
  const visit = (id: string, chain: string[]): void => {
    const mod = byId.get(id);
    if (!mod) return;
    for (const requirement of mod.manifest.requires) {
      const nextChain = [...chain, requirement];
      if (!byId.has(requirement)) {
        problems.push(
          `Cannot boot: module "${id}" requires unknown module "${requirement}" (chain: ${nextChain.join(' -> ')})`,
        );
        continue;
      }
      if (!enabled.has(requirement)) {
        problems.push(
          `Cannot boot: module "${id}" requires "${requirement}", which is disabled (chain: ${nextChain.join(' -> ')})`,
        );
        continue;
      }
      if (!chain.includes(requirement)) visit(requirement, nextChain);
    }
  };
  for (const id of enabled) visit(id, [id]);
  if (problems.length > 0) throw new ModuleResolutionError(problems.join('\n'));
  const chosen = input.modules.filter((mod) => mod.kind === 'trunk' || selected.has(mod.manifest.id));
  return sortModules(chosen);
}
