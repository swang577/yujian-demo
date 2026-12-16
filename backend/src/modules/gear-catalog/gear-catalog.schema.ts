import { ApiException } from '../../core/kernel/http/api.exception';
import { assertDraftSchema, schemaErrors } from '../../core/sports/schema-validator';

const WEIGHT_CLASSES = ['2U', '3U', '4U', '5U', '6U'] as const;
const BALANCE = ['head_heavy', 'slightly_head_heavy', 'even', 'head_light'] as const;
const STIFFNESS = ['stiff', 'medium', 'flexible'] as const;
const PLAY_STYLE = ['attack', 'all_round', 'control', 'speed'] as const;

export const BADMINTON_RACKET_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: [
    'weightClass',
    'weightGramsMin',
    'weightGramsMax',
    'balance',
    'balancePointMm',
    'shaftStiffness',
    'maxTensionLbs',
    'playStyle',
    'recommendedLevel',
    'frameMaterial',
  ],
  properties: {
    weightClass: { type: 'string', enum: [...WEIGHT_CLASSES] },
    weightGramsMin: { type: 'integer', minimum: 60, maximum: 120 },
    weightGramsMax: { type: 'integer', minimum: 60, maximum: 120 },
    balance: { type: 'string', enum: [...BALANCE] },
    balancePointMm: { type: 'integer', minimum: 250, maximum: 350 },
    shaftStiffness: { type: 'string', enum: [...STIFFNESS] },
    maxTensionLbs: { type: 'integer', minimum: 16, maximum: 40 },
    playStyle: { type: 'string', enum: [...PLAY_STYLE] },
    recommendedLevel: { type: 'integer', minimum: 1, maximum: 5 },
    frameMaterial: { type: 'string', minLength: 1, maxLength: 80 },
    lengthMm: { type: 'integer', minimum: 600, maximum: 700 },
  },
} as const;

export const PERMISSIVE_SPEC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: true,
} as const;

export function demoImportAllowed(appEnv: string): boolean {
  return appEnv === 'local' || appEnv === 'sandbox';
}

export function isBadmintonRacket(sportId: string, code: string): boolean {
  return sportId === 'badminton' && code === 'racket';
}

export function badmintonRacketSchemaGaps(schema: unknown): string[] {
  if (!isRecord(schema)) return ['schema'];
  const properties = schema.properties;
  if (!isRecord(properties)) return ['properties'];
  const gaps: string[] = [];
  const required = new Set([
    'weightClass',
    'weightGramsMin',
    'weightGramsMax',
    'balance',
    'balancePointMm',
    'shaftStiffness',
    'maxTensionLbs',
    'playStyle',
    'recommendedLevel',
    'frameMaterial',
    'lengthMm',
  ]);
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(properties, key)) gaps.push(key);
  }
  gaps.push(...missingEnum(properties.weightClass, WEIGHT_CLASSES, 'weightClass'));
  gaps.push(...missingEnum(properties.balance, BALANCE, 'balance'));
  gaps.push(...missingEnum(properties.shaftStiffness, STIFFNESS, 'shaftStiffness'));
  gaps.push(...missingEnum(properties.playStyle, PLAY_STYLE, 'playStyle'));
  return gaps;
}

export function assertStoredSchema(schema: unknown): void {
  try {
    assertDraftSchema(schema);
  } catch (error) {
    if (error instanceof ApiException && error.code === 'VALIDATION_FAILED') throw error;
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
}

export function assertSpecObject(schema: unknown, value: Record<string, unknown>): void {
  if (schemaErrors(schema, value).length > 0) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
}

export function assertRacketSchema(schema: unknown): void {
  if (badmintonRacketSchemaGaps(schema).length > 0) throw new ApiException(422, 'GEAR_SCHEMA_INVALID');
}

function missingEnum(property: unknown, expected: readonly string[], key: string): string[] {
  if (!isRecord(property) || !Array.isArray(property.enum)) return [`${key}:enum`];
  return expected.filter((item) => !property.enum?.some((candidate) => candidate === item)).map((item) => `${key}:${item}`);
}

function isRecord(value: unknown): value is Record<string, unknown> & { enum?: unknown[] } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
