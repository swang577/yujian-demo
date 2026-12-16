import { assertMainlandPhone } from '../identity/phone';

export function normalizeAdminPhone(input: string): string {
  const trimmed = input.trim();
  if (/^1\d{10}$/.test(trimmed)) return `+86${trimmed}`;
  return assertMainlandPhone(trimmed);
}

export function maskMainlandPhone(e164: string): string {
  const national = e164.startsWith('+86') ? e164.slice(3) : e164.replace(/^\+/, '');
  if (!/^1\d{10}$/.test(national)) return '****';
  return `${national.slice(0, 3)}****${national.slice(-4)}`;
}
