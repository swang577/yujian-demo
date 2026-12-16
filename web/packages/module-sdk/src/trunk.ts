export const TRUNK_MODULE_IDS = [
  'kernel',
  'identity',
  'consent',
  'profiles',
  'sports',
  'tenancy',
  'media',
  'notifications',
  'commerce',
  'admin',
] as const;

export type TrunkModuleId = (typeof TRUNK_MODULE_IDS)[number];

const trunkIds: ReadonlySet<string> = new Set(TRUNK_MODULE_IDS);

export function isTrunkModule(id: string): boolean {
  return trunkIds.has(id);
}
