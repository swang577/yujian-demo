import type { ModuleDefinition } from './module-definitions';

interface CruiserRule {
  name: string;
  severity: 'error';
  from: { path: string; pathNot?: string };
  to: { path: string; pathNot?: string };
}

export function boundaryRules(definitions: readonly ModuleDefinition[]): CruiserRule[] {
  const addons = definitions.filter((mod) => mod.kind === 'addon');
  const byId = new Map(definitions.map((mod) => [mod.manifest.id, mod]));
  const addonRules: CruiserRule[] = addons.map((mod) => {
    const allowed = new Set<string>([mod.folder, 'src/core', 'src/ports', 'src/contracts']);
    const seen = new Set<string>();
    const walk = (id: string): void => {
      if (seen.has(id)) return;
      seen.add(id);
      const current = byId.get(id);
      if (!current) return;
      for (const requirement of current.manifest.requires) {
        const ancestor = byId.get(requirement);
        if (ancestor?.folder.startsWith('src/modules/')) allowed.add(ancestor.folder);
        walk(requirement);
      }
    };
    walk(mod.manifest.id);
    const pathNot = [...allowed].map((folder) => `^${folder}(/|$)`).join('|');
    return {
      name: `module-${mod.manifest.id}-boundary`,
      severity: 'error',
      from: { path: `^${mod.folder}/` },
      to: { path: '^src/', pathNot },
    };
  });
  return [
    ...addonRules,
    {
      name: 'core-does-not-import-modules',
      severity: 'error',
      // The registry is the single composition root that may reference add-on manifest paths for tooling and boot.
      from: { path: '^src/core/', pathNot: '^src/core/kernel/module-definitions\\.ts$' },
      to: { path: '^src/modules/' },
    },
  ];
}

export function renderBoundaryConfig(definitions: readonly ModuleDefinition[]): string {
  const config = {
    forbidden: boundaryRules(definitions),
    options: {
      doNotFollow: { path: 'node_modules' },
      tsPreCompilationDeps: true,
      enhancedResolveOptions: {
        exportsFields: ['exports'],
        conditionNames: ['import', 'require', 'node', 'default'],
      },
    },
  };
  return `module.exports = ${JSON.stringify(config, null, 2)};\n`;
}
