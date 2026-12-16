export const HOLD_TTL_SECONDS = 900;
export const LOW_BALANCE_THRESHOLD = 4;
export const PACKAGE_ACTIVE = { key: 'package.active', zh: '课包', en: 'Class package' } as const;

export function addValidity(paidAt: Date, validityDays: number): Date {
  return new Date(paidAt.getTime() + validityDays * 24 * 60 * 60 * 1000);
}

export function quoteExpired(createdAt: Date, now = new Date()): boolean {
  return now.getTime() >= createdAt.getTime() + HOLD_TTL_SECONDS * 1000;
}

export function coversTemplate(templateIds: readonly string[] | null, templateId: string): boolean {
  return templateIds?.includes(templateId) ?? false;
}

export function coversPrivate(lessonTypes: readonly string[] | null): boolean {
  return lessonTypes?.includes('private') ?? false;
}

export function shouldNotifyLow(balanceAfter: number, notifiedAt: Date | null): boolean {
  return balanceAfter <= LOW_BALANCE_THRESHOLD && notifiedAt === null;
}
