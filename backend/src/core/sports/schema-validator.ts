import { ApiException } from '../kernel/http/api.exception';

interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minLength?: number;
  allOf?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  not?: Schema;
  if?: Schema;
  then?: Schema;
  else?: Schema;
  $schema?: string;
}

const KEYS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'enum',
  'const',
  'minimum',
  'maximum',
  'maxLength',
  'minLength',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
  '$schema',
  '$id',
  'title',
  'description',
  'default',
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function matches(type: string, data: unknown): boolean {
  if (type === 'object') return isObject(data);
  if (type === 'array') return Array.isArray(data);
  if (type === 'string') return typeof data === 'string';
  if (type === 'boolean') return typeof data === 'boolean';
  if (type === 'null') return data === null;
  if (type === 'integer') return typeof data === 'number' && Number.isInteger(data);
  if (type === 'number') return typeof data === 'number' && Number.isFinite(data);
  return false;
}

function asSchema(value: unknown): Schema | null {
  if (!isObject(value)) return null;
  return value as Schema;
}

export function schemaErrors(schema: unknown, data: unknown): string[] {
  const parsed = asSchema(schema);
  if (!parsed) return ['schema'];
  return evaluate(parsed, data);
}

function evaluate(schema: Schema, data: unknown): string[] {
  const errors: string[] = [];
  if (schema.enum && !schema.enum.some((item) => same(item, data))) errors.push('enum');
  if ('const' in schema && !same(schema.const, data)) errors.push('const');
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matches(type, data))) errors.push('type');
  }
  if (typeof data === 'number') {
    if (typeof schema.minimum === 'number' && data < schema.minimum) errors.push('minimum');
    if (typeof schema.maximum === 'number' && data > schema.maximum) errors.push('maximum');
  }
  if (typeof data === 'string') {
    if (typeof schema.maxLength === 'number' && data.length > schema.maxLength) errors.push('maxLength');
    if (typeof schema.minLength === 'number' && data.length < schema.minLength) errors.push('minLength');
  }
  const checksObject =
    schema.type === 'object' ||
    schema.properties !== undefined ||
    schema.required !== undefined ||
    schema.additionalProperties !== undefined;
  if (checksObject) {
    if (!isObject(data)) errors.push('object');
    else {
      const props = schema.properties ?? {};
      for (const key of schema.required ?? []) {
        if (!Object.prototype.hasOwnProperty.call(data, key)) errors.push(`required:${key}`);
      }
      for (const [key, value] of Object.entries(data)) {
        const child = props[key];
        if (child) errors.push(...evaluate(child, value));
        else if (schema.additionalProperties === false) errors.push(`additional:${key}`);
        else if (isObject(schema.additionalProperties)) errors.push(...evaluate(schema.additionalProperties, value));
      }
    }
  }
  for (const sub of schema.allOf ?? []) errors.push(...evaluate(sub, data));
  if (schema.anyOf && !schema.anyOf.some((sub) => evaluate(sub, data).length === 0)) errors.push('anyOf');
  if (schema.oneOf && schema.oneOf.filter((sub) => evaluate(sub, data).length === 0).length !== 1) errors.push('oneOf');
  if (schema.not && evaluate(schema.not, data).length === 0) errors.push('not');
  if (schema.if) {
    const matched = evaluate(schema.if, data).length === 0;
    if (matched && schema.then) errors.push(...evaluate(schema.then, data));
    if (!matched && schema.else) errors.push(...evaluate(schema.else, data));
  }
  return errors;
}

export function assertDraftSchema(schema: unknown): void {
  walk(schema, true);
}

function walk(value: unknown, root: boolean): void {
  if (!isObject(value)) throw new ApiException(400, 'VALIDATION_FAILED');
  for (const key of Object.keys(value)) {
    if (!KEYS.has(key)) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  const schema = value as Schema;
  if (root) {
    const declared = schema.$schema;
    if (typeof declared !== 'string' || !declared.includes('2020-12')) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  const type = schema.type;
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    const allowed = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
    if (!types.every((item) => typeof item === 'string' && allowed.has(item))) throw new ApiException(400, 'VALIDATION_FAILED');
  }
  if (schema.properties !== undefined) {
    if (!isObject(schema.properties)) throw new ApiException(400, 'VALIDATION_FAILED');
    for (const child of Object.values(schema.properties)) walk(child, false);
  }
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required) || schema.required.some((item) => typeof item !== 'string')) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
  }
  const extra = schema.additionalProperties;
  if (isObject(extra)) walk(extra, false);
  else if (extra !== undefined && typeof extra !== 'boolean') throw new ApiException(400, 'VALIDATION_FAILED');
  for (const key of ['allOf', 'anyOf', 'oneOf'] as const) {
    const value = schema[key];
    if (value === undefined) continue;
    if (!Array.isArray(value)) throw new ApiException(400, 'VALIDATION_FAILED');
    for (const child of value) walk(child, false);
  }
  for (const key of ['not', 'if', 'then', 'else'] as const) {
    if (schema[key] !== undefined) walk(schema[key], false);
  }
}
