/** Client-side mirror of the backend's publish checks, so mistakes show before the confirm step. */
const KEYS = new Set([
  'type', 'properties', 'required', 'additionalProperties', 'enum', 'const', 'minimum', 'maximum', 'maxLength', 'minLength',
  'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', '$schema', '$id', 'title', 'description', 'default',
]);
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export type JsonObject = Record<string, unknown>;
export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseJsonObject(text: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** First unsupported keyword, else null. Walks every sub-schema. */
export function unsupportedKeyword(schema: unknown): string | null {
  if (!isObject(schema)) return null;
  for (const [key, value] of Object.entries(schema)) {
    if (!KEYS.has(key)) return key;
    const children =
      key === 'properties' && isObject(value)
        ? Object.values(value)
        : ['allOf', 'anyOf', 'oneOf'].includes(key) && Array.isArray(value)
          ? value
          : ['not', 'if', 'then', 'else', 'additionalProperties'].includes(key)
            ? [value]
            : [];
    for (const child of children) {
      const found = unsupportedKeyword(child);
      if (found) return found;
    }
  }
  return null;
}

export function isHigherVersion(next: string, current: string | null): boolean {
  const a = SEMVER.exec(next);
  if (!a) return false;
  const b = current ? SEMVER.exec(current) : null;
  if (!b) return true;
  for (let i = 1; i <= 3; i += 1) {
    if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  }
  return false;
}

export function bumpPatch(version: string | null): string {
  const m = version ? SEMVER.exec(version) : null;
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : '1.0.0';
}

export type FieldRow = { name: string; type: string; required: boolean; rule: string };

/** Read-only preview of the top-level profile fields. */
export function schemaFields(schema: unknown): FieldRow[] {
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(schema.properties).map(([name, raw]) => {
    const def = isObject(raw) ? raw : {};
    const rules: string[] = [];
    if (Array.isArray(def.enum)) rules.push(def.enum.join(' | '));
    if (def.minimum !== undefined || def.maximum !== undefined) rules.push(`${def.minimum ?? ''}..${def.maximum ?? ''}`);
    if (def.maxLength !== undefined) rules.push(`≤${def.maxLength}`);
    const type = typeof def.type === 'string' ? def.type : Array.isArray(def.enum) ? 'enum' : '—';
    return { name, type, required: required.includes(name), rule: rules.join(', ') };
  });
}
