export const EXTENSION_SLOTS = [
  'checkoutLines',
  'reviewTargets',
  'advisorTools',
  'reminderRules',
  'homeTiles',
  'profileSections',
  'linkTargets',
  'fieldEncryption',
  'dataExports',
  'capabilitiesContributors',
  'notificationTemplates',
] as const;

export type ExtensionSlot = (typeof EXTENSION_SLOTS)[number];

export interface ModuleManifest {
  id: string;
  version: string;
  requires: readonly string[];
  publishes: readonly string[];
  subscribes: readonly string[];
  provides: Partial<Record<ExtensionSlot, readonly string[]>>;
  excludeFromAll?: boolean;
}

export function defineModule<T extends ModuleManifest>(manifest: T): T {
  return manifest;
}
