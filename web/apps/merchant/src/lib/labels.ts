import type { Locale } from './i18n';

/** `pick(locale)('中文', 'English')` for screens whose strings live next to their markup. */
export const pick = (locale: Locale) => (zh: string, en: string) => (locale === 'en' ? en : zh);

export const sportName = (id: string, locale: Locale) =>
  id === 'badminton' ? pick(locale)('羽毛球', 'Badminton') : id === 'fencing' ? pick(locale)('击剑', 'Fencing') : id;

export const WEAPONS = ['foil', 'epee', 'sabre'] as const;
export const weaponName = (id: string, locale: Locale) =>
  id === 'foil' ? pick(locale)('花剑', 'Foil') : id === 'epee' ? pick(locale)('重剑', 'Épée') : id === 'sabre' ? pick(locale)('佩剑', 'Sabre') : id;

/** Accounts and members have no public name; show a short stable tag, never a full id. */
export const shortId = (id: string) => id.slice(-4);
