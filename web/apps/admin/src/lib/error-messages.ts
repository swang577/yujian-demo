import type { Locale } from '@aiyundong/ui';

/**
 * One error table for the admin console: backend/BFF code to zh-CN and en copy plus a fix hint.
 * Backend `message` text is zh-only and never shown.
 */
export type Described = { message: string; hint: string };
type Entry = Record<Locale, Described>;

const GENERIC_CREDENTIALS: Entry = {
  'zh-CN': { message: '手机号或验证码不正确。', hint: '请确认后重试，或重新获取验证码。' },
  en: { message: 'The number or code is not correct.', hint: 'Check and retry, or request a new code.' },
};

const SESSION_ENDED: Entry = {
  'zh-CN': { message: '登录已失效。', hint: '请重新登录。' },
  en: { message: 'Your session ended.', hint: 'Sign in again.' },
};

const TABLE: Record<string, Entry> = {
  INVALID_INPUT: {
    'zh-CN': { message: '手机号或验证码格式不正确。', hint: '请输入 11 位大陆手机号和 6 位数字。' },
    en: { message: 'The format is not valid.', hint: 'Check the mobile number (11 digits) and the 6-digit code.' },
  },
  VALIDATION_FAILED: {
    'zh-CN': { message: '手机号或验证码格式不正确。', hint: '请输入 11 位大陆手机号和 6 位数字。' },
    en: { message: 'The format is not valid.', hint: 'Check the mobile number (11 digits) and the 6-digit code.' },
  },
  INVALID_BODY: {
    'zh-CN': { message: '请求内容无法识别。', hint: '请刷新页面后重试。' },
    en: { message: 'The request could not be read.', hint: 'Reload the page and try again.' },
  },
  PHONE_REGION_NOT_SUPPORTED: {
    'zh-CN': { message: '仅支持中国大陆手机号。', hint: '请输入 11 位大陆手机号。' },
    en: { message: 'Only mainland China numbers are supported.', hint: 'Enter an 11-digit mainland number.' },
  },
  // Same text on purpose: the backend leaks which phones are admins (gap B4).
  ADMIN_NOT_FOUND: GENERIC_CREDENTIALS,
  INVALID_OTP: GENERIC_CREDENTIALS,
  RATE_LIMITED: {
    'zh-CN': { message: '请求太频繁。', hint: '请 15 分钟后再试。' },
    en: { message: 'Too many requests.', hint: 'Try again in 15 minutes.' },
  },
  ACCOUNT_DISABLED: {
    'zh-CN': { message: '此账号已停用。', hint: '请联系超级管理员。' },
    en: { message: 'This account is disabled.', hint: 'Contact a super admin.' },
  },
  INVALID_TOTP: {
    'zh-CN': { message: '动态口令不正确。', hint: '口令每 30 秒更新，请输入验证器里当前的 6 位数字。' },
    en: { message: 'Wrong code.', hint: 'It changes every 30 seconds; enter the current 6 digits.' },
  },
  TOTP_TRIES_EXCEEDED: {
    'zh-CN': { message: '动态口令多次输错，请重新验证短信。', hint: '请先核对手机时间。继续输错账号会被锁定 1 小时。' },
    en: { message: 'Too many wrong codes. Verify by SMS again.', hint: 'Check your phone clock first; more wrong codes lock the account for 1 hour.' },
  },
  CHALLENGE_EXPIRED: {
    'zh-CN': { message: '短信验证已过期（10 分钟）。', hint: '请重新获取验证码。' },
    en: { message: 'Your SMS check expired (10 minutes).', hint: 'Request a new code.' },
  },
  TOTP_NOT_ENROLLED: {
    'zh-CN': { message: '还没有绑定验证器。', hint: '请重新登录并完成绑定。' },
    en: { message: 'No authenticator set up yet.', hint: 'Sign in again to set one up.' },
  },
  CSRF_MISMATCH: {
    'zh-CN': { message: '页面已过期。', hint: '请刷新后重试。' },
    en: { message: 'Page expired.', hint: 'Reload and try again.' },
  },
  UPSTREAM_UNAVAILABLE: {
    'zh-CN': { message: '服务暂时不可用。', hint: '请稍后重试。' },
    en: { message: 'Service unavailable.', hint: 'Try again shortly.' },
  },
  IP_NOT_ALLOWED: {
    'zh-CN': { message: '当前网络不在允许范围内。', hint: '请连接办公网络后重试。' },
    en: { message: 'This network is not allowed.', hint: 'Connect to the office network.' },
  },
  UNAUTHORIZED: SESSION_ENDED,
  WRONG_AUTH_REALM: SESSION_ENDED,
  MFA_SESSION_STALE: {
    'zh-CN': { message: '为保护账号，需要确认身份。', hint: '请重新登录。' },
    en: { message: 'For safety, confirm it is you.', hint: 'Sign in again.' },
  },
  FORBIDDEN: {
    'zh-CN': { message: '当前账号没有权限执行此操作。', hint: '如需开通请联系超级管理员。' },
    en: { message: 'Your account does not have permission.', hint: 'Ask a super admin to grant access.' },
  },
};

const TOTP_RATE_LIMITED: Entry = {
  'zh-CN': { message: '口令错误次数过多，已暂时锁定 1 小时。', hint: '请稍后再试或联系超级管理员。' },
  en: { message: 'Too many wrong codes; locked for 1 hour.', hint: 'Try later or ask a super admin.' },
};

export type ErrorScope = 'sms' | 'totp';

export const KNOWN_ERROR_CODES: readonly string[] = Object.keys(TABLE);

export function describeError(code: string | null | undefined, locale: Locale, scope: ErrorScope = 'sms'): Described {
  if (code === 'RATE_LIMITED' && scope === 'totp') {
    return TOTP_RATE_LIMITED[locale];
  }
  const entry = (code ? TABLE[code] : undefined) ?? TABLE.UPSTREAM_UNAVAILABLE;
  return (entry ?? GENERIC_CREDENTIALS)[locale];
}

/** Codes that mean "the token is no good, sign in again". 403 FORBIDDEN is "no access", not in this set. */
const SESSION_ENDED_CODES = new Set(['UNAUTHORIZED', 'WRONG_AUTH_REALM', 'ACCOUNT_DISABLED', 'MFA_SESSION_STALE']);

export function isSessionEnded(code: string | null | undefined): boolean {
  return code != null && SESSION_ENDED_CODES.has(code);
}

/** `expired` for a plain end of session, `session` for stale MFA/realm/disabled (login page copy differs). */
export function sessionEndReason(code: string | null | undefined): 'expired' | 'session' {
  return code === 'UNAUTHORIZED' ? 'expired' : 'session';
}
