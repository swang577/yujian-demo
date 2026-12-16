import createClient from 'openapi-fetch';
import type { paths } from './generated/schema';

export function createApiClient(baseUrl: string) {
  return createClient<paths>({ baseUrl });
}

export function serverBaseUrl(): string {
  return process.env.BACKEND_URL || 'http://localhost:8080';
}

export function cookiesAreSecure(): boolean {
  return process.env.APP_ENV !== 'local';
}
