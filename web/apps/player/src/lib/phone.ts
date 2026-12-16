import { MAINLAND_MOBILE, SMS_CODE } from '@aiyundong/api-client/phone';

export { MAINLAND_MOBILE, SMS_CODE };

export function isMainlandMobile(value: string): boolean {
  return MAINLAND_MOBILE.test(value);
}

export function isSmsCode(value: string): boolean {
  return SMS_CODE.test(value);
}

/** The browser only ever holds the 11 digits; the +86 prefix is added server-side. */
export function phoneToE164(national: string): string {
  return `+86${national}`;
}
