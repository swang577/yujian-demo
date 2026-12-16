import { ApiException } from '../kernel/http/api.exception';

export const MAINLAND_PHONE = /^\+861\d{10}$/;

export function assertMainlandPhone(phone: string): string {
  const normalized = phone.trim();
  if (!MAINLAND_PHONE.test(normalized)) throw new ApiException(400, 'PHONE_REGION_NOT_SUPPORTED');
  return normalized;
}

export function maskPhone(phone: string): string {
  if (phone.length < 10) return '****';
  return `${phone.slice(0, 6)}****${phone.slice(-4)}`;
}
