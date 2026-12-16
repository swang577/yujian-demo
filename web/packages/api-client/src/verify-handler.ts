import { randomUUID, timingSafeEqual } from 'node:crypto';
import spec from '../openapi.json';
import { cookiesAreSecure, createApiClient } from './client';
import {
  CSRF_HEADER,
  MAINLAND_MOBILE,
  MERCHANT_SMS_REQUEST_PATH,
  MERCHANT_SMS_VERIFY_PATH,
  REFRESH_MAX_AGE_SECONDS,
  SMS_CODE,
} from './constants';

export type SessionCookieNames = {
  access: string;
  refresh: string;
  csrf: string;
};

const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function errorEnvelope(code: string, message: string) {
  return { error: { code, message, requestId: randomUUID() } };
}

function readCookie(header: string | null, name: string): string | undefined {
  if (!header) {
    return undefined;
  }
  for (const part of header.split(';')) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

function csrfMatches(request: Request, csrfCookieName: string): boolean {
  const csrfHeader = request.headers.get(CSRF_HEADER);
  const csrfCookie = readCookie(request.headers.get('cookie'), csrfCookieName);
  return Boolean(csrfHeader && csrfCookie && safeEqual(csrfHeader, csrfCookie));
}

function sessionCookie(name: string, value: string, httpOnly: boolean, maxAge: number): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAge}`, 'SameSite=Lax'];
  if (cookiesAreSecure()) {
    parts.push('Secure');
  }
  if (httpOnly) {
    parts.push('HttpOnly');
  }
  return parts.join('; ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isWellFormedError(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.error)) {
    return false;
  }
  const { code, message, requestId } = value.error;
  return (
    typeof code === 'string' &&
    ERROR_CODE.test(code) &&
    typeof message === 'string' &&
    message.length <= 200 &&
    typeof requestId === 'string'
  );
}

export function specHasPath(path: string): boolean {
  if (!isRecord(spec) || !isRecord(spec.paths)) {
    return false;
  }
  return Object.prototype.hasOwnProperty.call(spec.paths, path);
}

type UpstreamResult = { status: number; payload: unknown };

async function postSms(
  baseUrl: string,
  path: string,
  body: { phone: string; code: string },
): Promise<UpstreamResult> {
  if (path === MERCHANT_SMS_VERIFY_PATH) {
    const client = createApiClient(baseUrl);
    const result = await client.POST(MERCHANT_SMS_VERIFY_PATH, {
      body: { ...body, platform: 'web_merchant' },
    });
    return { status: result.response.status, payload: result.response.ok ? result.data : result.error };
  }
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload: unknown = await response.json().catch(() => null);
  return { status: response.status, payload };
}

function upstreamFailure(status: number, payload: unknown): Response {
  if (status >= 400 && status < 500 && isWellFormedError(payload)) {
    return json(payload, status);
  }
  return json(errorEnvelope('UPSTREAM_UNAVAILABLE', 'Backend unavailable'), 502);
}

function readCredentials(payload: unknown): { phone: string; code: string } | null {
  if (!isRecord(payload)) {
    return null;
  }
  const phone = typeof payload.phone === 'string' ? payload.phone : '';
  const code = typeof payload.code === 'string' ? payload.code : '';
  if (!MAINLAND_MOBILE.test(phone) || !SMS_CODE.test(code)) {
    return null;
  }
  return { phone, code };
}

function tokenPair(payload: unknown): { accessToken: string; refreshToken: string; expiresIn: number } | null {
  if (!isRecord(payload)) {
    return null;
  }
  const accessToken = payload.accessToken;
  const refreshToken = payload.refreshToken;
  const expiresIn = payload.expiresIn;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    return null;
  }
  if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
    return null;
  }
  const maxAge = typeof expiresIn === 'number' && Number.isInteger(expiresIn) && expiresIn > 0 ? expiresIn : 900;
  return { accessToken, refreshToken, expiresIn: maxAge };
}

export function createVerifyHandler(options: {
  cookies: SessionCookieNames;
  resolveBaseUrl: () => string;
  upstreamPath: string;
  ready?: () => boolean;
}) {
  return async function POST(request: Request): Promise<Response> {
    if (!csrfMatches(request, options.cookies.csrf)) {
      return json(errorEnvelope('CSRF_MISMATCH', 'CSRF token mismatch'), 403);
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json(errorEnvelope('INVALID_BODY', 'Invalid JSON'), 400);
    }

    const credentials = readCredentials(payload);
    if (!credentials) {
      return json(errorEnvelope('INVALID_INPUT', 'Invalid phone or code'), 400);
    }

    if (options.ready && !options.ready()) {
      return json(errorEnvelope('ADMIN_AUTH_NOT_READY', 'Admin sign-in is not available'), 501);
    }

    try {
      const upstream = await postSms(options.resolveBaseUrl(), options.upstreamPath, {
        phone: `+86${credentials.phone}`,
        code: credentials.code,
      });
      if (upstream.status < 200 || upstream.status >= 300) {
        return upstreamFailure(upstream.status, upstream.payload);
      }
      const tokens = tokenPair(upstream.payload);
      if (!tokens) {
        return json(errorEnvelope('UPSTREAM_ERROR', 'Upstream error'), 502);
      }
      const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
      headers.append('set-cookie', sessionCookie(options.cookies.access, tokens.accessToken, true, tokens.expiresIn));
      headers.append(
        'set-cookie',
        sessionCookie(options.cookies.refresh, tokens.refreshToken, true, REFRESH_MAX_AGE_SECONDS),
      );
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    } catch {
      return json(errorEnvelope('UPSTREAM_UNAVAILABLE', 'Backend unavailable'), 502);
    }
  };
}

export function createSmsRequestHandler(options: { csrfCookie: string; resolveBaseUrl: () => string }) {
  return async function POST(request: Request): Promise<Response> {
    if (!csrfMatches(request, options.csrfCookie)) {
      return json(errorEnvelope('CSRF_MISMATCH', 'CSRF token mismatch'), 403);
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json(errorEnvelope('INVALID_BODY', 'Invalid JSON'), 400);
    }

    const phone = isRecord(payload) && typeof payload.phone === 'string' ? payload.phone : '';
    if (!MAINLAND_MOBILE.test(phone)) {
      return json(errorEnvelope('INVALID_INPUT', 'Invalid phone'), 400);
    }

    try {
      const client = createApiClient(options.resolveBaseUrl());
      const result = await client.POST(MERCHANT_SMS_REQUEST_PATH, { body: { phone: `+86${phone}` } });
      if (!result.response.ok) {
        return upstreamFailure(result.response.status, result.error);
      }
      return json({ ok: true }, 200);
    } catch {
      return json(errorEnvelope('UPSTREAM_UNAVAILABLE', 'Backend unavailable'), 502);
    }
  };
}

export function createLogoutHandler(options: { cookies: SessionCookieNames }) {
  return async function POST(request: Request): Promise<Response> {
    if (!csrfMatches(request, options.cookies.csrf)) {
      return json(errorEnvelope('CSRF_MISMATCH', 'CSRF token mismatch'), 403);
    }
    const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
    headers.append('set-cookie', sessionCookie(options.cookies.access, '', true, 0));
    headers.append('set-cookie', sessionCookie(options.cookies.refresh, '', true, 0));
    headers.append('set-cookie', sessionCookie(options.cookies.csrf, '', false, 0));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  };
}
