export type Sport = { id: string; name: string; nameZh: string; nameEn: string; open: boolean; iconKey: string };
export type SportLevels = { scaleKey: string; min: number; max: number; labels: Record<string, string> };
export type SportDetail = Sport & { levels: SportLevels[] };
export type SportGuide = {
  sportId: string;
  lang: string;
  what: string;
  who: string;
  types: Array<{ name: string; summary: string }>;
  cost: Array<{ item: string; range: string }>;
  faq: Array<{ question: string; answer: string }>;
};
export type SportSchema = {
  required: string[];
  properties: Record<string, unknown>;
  version?: string;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isSport(v: unknown): v is Sport {
  return isObj(v) && typeof v.id === 'string' && typeof v.nameZh === 'string' && typeof v.open === 'boolean';
}
export function isSportList(v: unknown): v is { items: Sport[] } {
  return isObj(v) && Array.isArray(v.items) && v.items.every(isSport);
}
export function isSportDetail(v: unknown): v is SportDetail {
  return isSport(v);
}
export function isSportGuide(v: unknown): v is SportGuide {
  return isObj(v) && typeof v.what === 'string' && Array.isArray(v.types) && Array.isArray(v.faq);
}
/** The live backend returns the JSON Schema under `jsonSchema`; `schema` or the top level are accepted too. */
export function readSchema(v: unknown): SportSchema | null {
  if (!isObj(v)) return null;
  const doc = isObj(v.jsonSchema) ? v.jsonSchema : isObj(v.schema) ? v.schema : v;
  if (!Array.isArray(doc.required) || !isObj(doc.properties)) return null;
  return { required: doc.required.filter((x): x is string => typeof x === 'string'), properties: doc.properties, version: typeof v.version === 'string' ? v.version : undefined };
}
