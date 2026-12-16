import { cookies } from 'next/headers';
import { LOCALE_COOKIE } from './cookies';
import { isLocale, type Locale } from './i18n';

export async function readLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : 'zh-CN';
}
