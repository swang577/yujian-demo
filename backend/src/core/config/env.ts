import { z } from 'zod';
import { isAllowlistEntry } from '../kernel/http/client-ip';

const nonEmpty = z.string().min(1);

export const envSchema = z.object({
  APP_ENV: z.enum(['local', 'test', 'sandbox', 'staging', 'production']),
  PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ENABLED_MODULES: z.string().default('all'),
  DATABASE_URL: nonEmpty,
  REDIS_URL: nonEmpty,
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(2_592_000),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  STORAGE_PROVIDER: z.enum(['s3', 'oss']).default('s3'),
  S3_ENDPOINT: nonEmpty,
  S3_REGION: nonEmpty,
  S3_BUCKET: nonEmpty,
  S3_ACCESS_KEY_ID: nonEmpty,
  S3_SECRET_ACCESS_KEY: nonEmpty,
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  SMS_PROVIDER: z.enum(['mock', 'aliyun']),
  PAYMENT_PROVIDER: z.enum(['mock', 'wechatpay', 'alipay']),
  PAYMENT_NOTIFY_BASE_URL: z.string().url().default('http://backend:8080'),
  /** Signs the mock payment callback. Unused, and not needed, in production. */
  MOCK_PAY_SECRET: z.string().default(''),
  INTERNAL_SERVICE_TOKEN: z.string().min(1),
  CHECKIN_TOKEN_SECRET: z.string().min(16),
  PUSH_PROVIDER: z.enum(['mock', 'jpush', 'apns']),
  MODERATION_PROVIDER: z.enum(['mock', 'aliyun']),
  MAPS_PROVIDER: z.enum(['mock', 'amap']),
  MOCK_CHINA_URL: z.string().url().default('http://localhost:4600'),
  LLM_PROVIDER: z.enum(['mock', 'dashscope']).default('mock'),
  LLM_BASE_URL: z.string().url().default('http://localhost:4700/v1'),
  LLM_API_KEY: nonEmpty,
  ALIYUN_REGION: z.string().default('cn-shanghai'),
  ALIYUN_ACCESS_KEY_ID: z.string().default(''),
  ALIYUN_ACCESS_KEY_SECRET: z.string().default(''),
  ALIYUN_SMS_SIGN_NAME: z.string().default(''),
  ALIYUN_SMS_TEMPLATE_CODE: z.string().default(''),
  // `message.type:SMS_123,...`: one approved Aliyun template per message type.
  ALIYUN_SMS_TEMPLATES: z
    .string()
    .default('')
    .transform((value, ctx) => {
      const codes: Record<string, string> = {};
      for (const entry of value.split(',').map((item) => item.trim())) {
        if (!entry) continue;
        const [key, code, ...rest] = entry.split(':').map((part) => part.trim());
        if (!key || !code || rest.length > 0) {
          ctx.addIssue({ code: 'custom', message: 'expected "message.type:TEMPLATE_CODE" entries' });
          return z.NEVER;
        }
        codes[key] = code;
      }
      return codes;
    }),
  SMS_DAILY_LIMIT_PER_USER: z.coerce.number().int().positive().default(20),
  /** Venue cancellations and changes pass the limit above, but never this one. */
  SMS_DAILY_CEILING_PER_USER: z.coerce.number().int().positive().default(60),
  SMS_DAILY_LIMIT_MERCHANT_ALERT: z.coerce.number().int().positive().default(100),
  SMS_DAILY_LIMIT_TOTAL: z.coerce.number().int().positive().default(5000),
  BOOKING_REMINDER_LEAD_MINUTES: z.coerce.number().int().min(0).max(2880).default(180),
  JPUSH_APP_KEY: z.string().default(''),
  JPUSH_MASTER_SECRET: z.string().default(''),
  APNS_KEY_ID: z.string().default(''),
  APNS_TEAM_ID: z.string().default(''),
  APNS_BUNDLE_ID: z.string().default(''),
  APNS_PRIVATE_KEY: z.string().default(''),
  WECHAT_PAY_APP_ID: z.string().default(''),
  WECHAT_PAY_MCH_ID: z.string().default(''),
  WECHAT_PAY_CERT_SERIAL: z.string().default(''),
  WECHAT_PAY_PRIVATE_KEY: z.string().default(''),
  WECHAT_PAY_API_V3_KEY: z.string().default(''),
  /** WeChat's own key, which signs its callbacks, and that key's id or certificate serial. */
  WECHAT_PAY_PLATFORM_PUBLIC_KEY: z.string().default(''),
  WECHAT_PAY_PLATFORM_SERIAL: z.string().default(''),
  ALIPAY_APP_ID: z.string().default(''),
  ALIPAY_PRIVATE_KEY: z.string().default(''),
  ALIPAY_PUBLIC_KEY: z.string().default(''),
  /** The merchant id (2088...) every Alipay callback must name. */
  ALIPAY_SELLER_ID: z.string().default(''),
  LLM_CHAT_MODEL: nonEmpty,
  LLM_EMBEDDING_MODEL: nonEmpty,
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1024),
  AI_FILING_NUMBER: z.string().default(''),
  FIELD_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32-byte base64'),
  FIELD_ENCRYPTION_KEY_ID: z.string().min(1).default('v1'),
  FIELD_ENCRYPTION_PREVIOUS_KEYS: z.string().default(''),
  PHONE_HASH_SECRET: z.string().min(16),
  IP_HASH_SALT: z.string().min(16),
  ADMIN_IP_ALLOWLIST: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ADMIN_CLIENT_IP_HEADER: z
    .string()
    .default('x-real-ip')
    .transform((value) => value.trim().toLowerCase() || 'x-real-ip'),
});

export type Env = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid environment: ${details}`);
  }
  if (parsed.data.APP_ENV === 'production') {
    if (parsed.data.ADMIN_IP_ALLOWLIST.length === 0) {
      throw new ConfigError('Invalid environment: ADMIN_IP_ALLOWLIST: production requires a non-empty admin IP allowlist');
    }
    const invalid = parsed.data.ADMIN_IP_ALLOWLIST.filter((entry) => !isAllowlistEntry(entry));
    if (invalid.length > 0) {
      throw new ConfigError('Invalid environment: ADMIN_IP_ALLOWLIST: invalid entry');
    }
    assertProductionSafe(parsed.data);
  } else if (parsed.data.MOCK_PAY_SECRET.length === 0) {
    throw new ConfigError('Invalid environment: MOCK_PAY_SECRET: required outside production');
  }
  assertLiveProviders(parsed.data);
  return parsed.data;
}

/** Anything that has ever been committed to a repository is public. */
const SAMPLE_VALUE = /local[-_ ]?(dev|only)|dev[-_]only|change[-_ ]?me|placeholder|secret[-_]change|sample|fill.?me|[<>]|^test$/i;
const PUBLIC_FIELD_KEYS = [
  'bG9jYWwtZGV2LW9ubHktZmllbGQta2V5LTMyYiEhISE=',
  'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
];
/** Secrets this system generates itself: long, varied, and each different. */
const OWN_SECRETS = [
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'INTERNAL_SERVICE_TOKEN',
  'CHECKIN_TOKEN_SECRET',
  'PHONE_HASH_SECRET',
  'IP_HASH_SALT',
] as const;
/** Issued by somebody else, so only samples can be told apart. */
const ISSUED_SECRETS = [
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'ALIYUN_ACCESS_KEY_ID',
  'ALIYUN_ACCESS_KEY_SECRET',
  'LLM_API_KEY',
  'WECHAT_PAY_API_V3_KEY',
  'JPUSH_MASTER_SECRET',
] as const;

/**
 * Production never runs on a simulator or a guessable secret. Maps (`amap`) and courier are not built yet: they boot,
 * and the features that need them refuse. Names only in the messages, never values.
 */
function assertProductionSafe(env: Env): void {
  const problems: string[] = [];
  for (const name of ['SMS_PROVIDER', 'PAYMENT_PROVIDER', 'PUSH_PROVIDER', 'MODERATION_PROVIDER', 'MAPS_PROVIDER', 'LLM_PROVIDER'] as const) {
    if (env[name] === 'mock') problems.push(`${name}: the mock is not allowed in production`);
  }
  const seen = new Map<string, string>();
  for (const name of OWN_SECRETS) {
    const value = env[name];
    if (value.length < 32) problems.push(`${name}: needs at least 32 random characters`);
    else if (SAMPLE_VALUE.test(value) || new Set(value).size < 10) problems.push(`${name}: is a sample or guessable value`);
    const twin = seen.get(value);
    if (twin) problems.push(`${name}: must differ from ${twin}`);
    seen.set(value, name);
  }
  for (const name of ISSUED_SECRETS) {
    if (env[name] && SAMPLE_VALUE.test(env[name])) problems.push(`${name}: is a sample value`);
  }
  const fieldKey = Buffer.from(env.FIELD_ENCRYPTION_KEY, 'base64');
  if (PUBLIC_FIELD_KEYS.includes(env.FIELD_ENCRYPTION_KEY) || new Set(fieldKey).size < 10) {
    problems.push('FIELD_ENCRYPTION_KEY: is a sample or guessable key');
  }
  if (/:\/\/aiyundong:aiyundong@/.test(env.DATABASE_URL)) problems.push('DATABASE_URL: uses the sample password');
  if (env.PAYMENT_PROVIDER === 'wechatpay' && Buffer.byteLength(env.WECHAT_PAY_API_V3_KEY) !== 32) {
    problems.push('WECHAT_PAY_API_V3_KEY: must be 32 bytes');
  }
  if (!env.PAYMENT_NOTIFY_BASE_URL.startsWith('https://')) problems.push('PAYMENT_NOTIFY_BASE_URL: must be https');
  if (env.LLM_CHAT_MODEL.startsWith('mock') || env.LLM_EMBEDDING_MODEL.startsWith('mock')) {
    problems.push('LLM_CHAT_MODEL, LLM_EMBEDDING_MODEL: mock models are not allowed in production');
  }
  if (problems.length > 0) throw new ConfigError(`Invalid environment: ${problems.join('; ')}`);
}

function assertLiveProviders(env: Env): void {
  if (env.STORAGE_PROVIDER === 'oss') {
    requireCredentials(env, 'oss', ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']);
  }
  if (env.SMS_PROVIDER === 'aliyun') {
    requireCredentials(env, 'aliyun sms', ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET', 'ALIYUN_SMS_SIGN_NAME', 'ALIYUN_SMS_TEMPLATE_CODE']);
  }
  if (env.PUSH_PROVIDER === 'jpush') requireCredentials(env, 'jpush', ['JPUSH_APP_KEY', 'JPUSH_MASTER_SECRET']);
  if (env.PUSH_PROVIDER === 'apns') {
    requireCredentials(env, 'apns', ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_BUNDLE_ID', 'APNS_PRIVATE_KEY']);
  }
  if (env.PAYMENT_PROVIDER === 'wechatpay') {
    requireCredentials(env, 'wechatpay', [
      'WECHAT_PAY_APP_ID',
      'WECHAT_PAY_MCH_ID',
      'WECHAT_PAY_CERT_SERIAL',
      'WECHAT_PAY_PRIVATE_KEY',
      'WECHAT_PAY_API_V3_KEY',
      'WECHAT_PAY_PLATFORM_PUBLIC_KEY',
      'WECHAT_PAY_PLATFORM_SERIAL',
    ]);
  }
  if (env.PAYMENT_PROVIDER === 'alipay') {
    requireCredentials(env, 'alipay', ['ALIPAY_APP_ID', 'ALIPAY_PRIVATE_KEY', 'ALIPAY_PUBLIC_KEY', 'ALIPAY_SELLER_ID']);
  }
  if (env.MODERATION_PROVIDER === 'aliyun') {
    requireCredentials(env, 'aliyun moderation', ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET']);
  }
  if (env.LLM_PROVIDER === 'dashscope') requireCredentials(env, 'dashscope', ['LLM_API_KEY']);
}

function requireCredentials(env: Env, provider: string, names: (keyof Env)[]): void {
  const missing = names.filter((name) => {
    const value = env[name];
    return typeof value !== 'string' || value.trim().length === 0;
  });
  if (missing.length === 0) return;
  throw new ConfigError(`Invalid environment: ${missing.join(', ')}: ${provider} requires a value`);
}
