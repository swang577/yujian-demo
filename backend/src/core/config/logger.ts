import { createHash } from 'node:crypto';
import { stdSerializers, type LoggerOptions } from 'pino';

export const REDACT_CENSOR = '[Redacted]';

export const REDACT_PATHS = [
  'phone',
  'idNumber',
  'token',
  'authorization',
  'password',
  '*.phone',
  '*.idNumber',
  '*.token',
  '*.authorization',
  '*.password',
  '*.*.phone',
  '*.*.idNumber',
  '*.*.token',
  '*.*.authorization',
  '*.*.password',
  'req.headers.authorization',
  'req.body.phone',
  'req.query.phone',
  'req.body.idNumber',
  'req.body.token',
  'req.body.authorization',
  'req.body.password',
  'uscc',
  '*.uscc',
  '*.*.uscc',
  'req.body.uscc',
  'phone_e164',
  '*.phone_e164',
  '*.*.phone_e164',
  'req.body.contactPhone',
  'code',
  '*.code',
  '*.*.code',
  'req.body.code',
  'accessToken',
  '*.accessToken',
  '*.*.accessToken',
  'req.body.accessToken',
  'refreshToken',
  '*.refreshToken',
  '*.*.refreshToken',
  'req.body.refreshToken',
  'payload',
  '*.payload',
  '*.*.payload',
  'req.body.payload',
  'req.headers.cookie',
  'req.remoteAddress',
  'req.ip',
  'req.headers["x-forwarded-for"]',
  'req.headers["x-internal-service-token"]',
  'req.headers["x-mock-signature"]',
  'uploadUrl',
  '*.uploadUrl',
  '*.*.uploadUrl',
  'req.body.uploadUrl',
  'totpSecret',
  'totpCode',
  'totp_secret',
  'challengeToken',
  'secret',
  'otpauthUri',
  '*.totpSecret',
  '*.totpCode',
  '*.totp_secret',
  '*.challengeToken',
  '*.secret',
  '*.otpauthUri',
  '*.*.totpSecret',
  '*.*.totpCode',
  '*.*.totp_secret',
  '*.*.challengeToken',
  '*.*.secret',
  '*.*.otpauthUri',
  'req.body.totpCode',
  'req.body.totpSecret',
  'req.body.totp_secret',
  'req.body.challengeToken',
  'req.body.secret',
  'req.body.otpauthUri',
  'jsonSchema',
  '*.jsonSchema',
  '*.*.jsonSchema',
  'req.body.jsonSchema',
  'uiSchema',
  '*.uiSchema',
  '*.*.uiSchema',
  'req.body.uiSchema',
  'req.body.content',
];

export function redactPhoneQuery(value: string): string {
  return value.replace(/([?&](?:phone|phone_e164|contactPhone)=)[^&#\s]*/gi, `$1${REDACT_CENSOR}`);
}

export function hashSearchQuery(value: string): string {
  if (!value.includes('/v1/gear-search')) return value;
  return value.replace(/([?&]q=)([^&#\s]*)/gi, (match, prefix: string, raw: string) => {
    if (!raw) return match;
    return `${prefix}${sha256(decodeQuery(raw))}`;
  });
}

/** An event partner invite code travels in the path and is a bearer secret. */
export function redactInviteCode(value: string): string {
  return value.replace(/(\/v1\/events\/invites\/)[^/?#\s]+/gi, `$1${REDACT_CENSOR}`);
}

function decodeQuery(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function loggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: REDACT_CENSOR,
    },
    serializers: {
      req(req: Parameters<typeof stdSerializers.req>[0]) {
        const serialized = stdSerializers.req(req) as {
          url?: string;
          query?: Record<string, unknown>;
          params?: Record<string, unknown>;
        };
        if (typeof serialized.url === 'string') {
          serialized.url = redactInviteCode(hashSearchQuery(redactPhoneQuery(serialized.url)));
          if (serialized.url.includes('/v1/events/invites/') && serialized.params) serialized.params = {};
        }
        if (serialized.url?.includes('/v1/gear-search') && serialized.query && typeof serialized.query.q === 'string') {
          serialized.query = { ...serialized.query, q: sha256(serialized.query.q) };
        }
        return serialized;
      },
    },
  };
}
