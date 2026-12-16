export type Weapon = 'foil' | 'epee' | 'sabre';
export type Hand = 'left' | 'right';
export type Grip = 'french' | 'pistol';

export type FencingForm = { weapon: Weapon | ''; hand: Hand | ''; grip: Grip | ''; lvl: string };
export type BadmintonForm = { level: number | null; style: string; hand: Hand | ''; usualTension: string; mainRacket: string };

export const LIMITS = { lvl: 80, style: 64, usualTension: 32, mainRacket: 128 } as const;

export function weaponNeedsGrip(weapon: Weapon | ''): boolean {
  return weapon === 'foil' || weapon === 'epee';
}

export type FencingErrors = Partial<Record<'weapon' | 'hand' | 'grip' | 'lvl', 'required' | 'tooLong'>>;

export function validateFencing(f: FencingForm): FencingErrors {
  const e: FencingErrors = {};
  if (!f.weapon) e.weapon = 'required';
  if (!f.hand) e.hand = 'required';
  if (weaponNeedsGrip(f.weapon) && !f.grip) e.grip = 'required';
  if (f.lvl.length > LIMITS.lvl) e.lvl = 'tooLong';
  return e;
}

/** Sabre never sends grip (the live schema rejects it); lvl is optional. */
export function fencingPayload(f: FencingForm): Record<string, string> {
  const payload: Record<string, string> = { weapon: f.weapon, hand: f.hand };
  if (weaponNeedsGrip(f.weapon)) payload.grip = f.grip;
  const lvl = f.lvl.trim();
  if (lvl) payload.lvl = lvl;
  return payload;
}

export type BadmintonErrors = Partial<Record<'level' | 'hand' | 'style' | 'usualTension' | 'mainRacket', 'required' | 'tooLong'>>;

export function validateBadminton(f: BadmintonForm): BadmintonErrors {
  const e: BadmintonErrors = {};
  if (f.level === null || f.level < 1 || f.level > 5) e.level = 'required';
  if (!f.hand) e.hand = 'required';
  if (f.style.length > LIMITS.style) e.style = 'tooLong';
  if (f.usualTension.length > LIMITS.usualTension) e.usualTension = 'tooLong';
  if (f.mainRacket.length > LIMITS.mainRacket) e.mainRacket = 'tooLong';
  return e;
}

/** All five keys are always sent; the three free-text ones may be empty strings (live schema). */
export function badmintonPayload(f: BadmintonForm): Record<string, string | number> {
  return {
    level: f.level ?? 0,
    style: f.style.trim(),
    hand: f.hand,
    usualTension: f.usualTension.trim(),
    mainRacket: f.mainRacket.trim(),
  };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function toFencingForm(profile: Record<string, unknown> | null): FencingForm {
  const p = profile ?? {};
  return {
    weapon: (['foil', 'epee', 'sabre'] as const).find((w) => w === p.weapon) ?? '',
    hand: (['left', 'right'] as const).find((h) => h === p.hand) ?? '',
    grip: (['french', 'pistol'] as const).find((g) => g === p.grip) ?? '',
    lvl: str(p.lvl),
  };
}

export function toBadmintonForm(profile: Record<string, unknown> | null): BadmintonForm {
  const p = profile ?? {};
  const level = typeof p.level === 'number' && p.level >= 1 && p.level <= 5 ? p.level : null;
  return {
    level,
    style: str(p.style),
    hand: (['left', 'right'] as const).find((h) => h === p.hand) ?? '',
    usualTension: str(p.usualTension),
    mainRacket: str(p.mainRacket),
  };
}

/**
 * Required fields in the live schema that this build does not know how to collect. If any exist
 * the form must refuse to submit a partial profile (brief R23).
 */
export function unknownRequiredFields(sportId: string, required: string[]): string[] {
  const known = sportId === 'fencing' ? ['weapon', 'hand', 'grip'] : sportId === 'badminton' ? ['level', 'style', 'hand', 'usualTension', 'mainRacket'] : [];
  return required.filter((f) => !known.includes(f));
}
