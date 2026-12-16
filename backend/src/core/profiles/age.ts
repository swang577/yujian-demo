import { shanghaiDay } from '../kernel/security/hash';

export function ageYears(dob: string, today = shanghaiDay()): number {
  const [year, month, day] = dob.split('-').map((part) => Number(part));
  const [todayYear, todayMonth, todayDay] = today.split('-').map((part) => Number(part));
  let age = todayYear - year;
  if (todayMonth < month || (todayMonth === month && todayDay < day)) age -= 1;
  return age;
}

export function parseDob(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [year, month, day] = value.split('-').map((part) => Number(part));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  if (value > shanghaiDay()) return '';
  return value;
}
