/** Hard limits block submit (the backend accepts absurd values, gap G5); soft ranges only warn. */
export const BODY_LIMITS = {
  height: { min: 50, max: 250 },
  weight: { min: 10, max: 300 },
  foot: { min: 10, max: 40 },
} as const;

const TYPICAL = {
  child: { height: [80, 200], weight: [10, 90], foot: [12, 30] },
  adult: { height: [140, 220], weight: [35, 150], foot: [20, 33] },
} as const;

export type BodyField = keyof typeof BODY_LIMITS;
export type BodyClass = 'ok' | 'warn' | 'block';
export type AgeGroup = 'child' | 'adult';

export function classifyBody(field: BodyField, value: number, group: AgeGroup): BodyClass {
  if (!Number.isFinite(value)) return 'block';
  const hard = BODY_LIMITS[field];
  if (value < hard.min || value > hard.max) return 'block';
  const [lo, hi] = TYPICAL[group][field];
  return value < lo || value > hi ? 'warn' : 'ok';
}

/** Parse a decimal typed by a person; empty means "not provided". */
export function parseDecimal(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.');
  if (t === '') return undefined;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

export function ageGroupOf(age: number): AgeGroup {
  return age < 18 ? 'child' : 'adult';
}

/** Member DTO foot is a string such as "26cm". */
export function footToNumber(foot: string | null): number | null {
  if (!foot) return null;
  const n = Number.parseFloat(foot);
  return Number.isFinite(n) ? n : null;
}
