import { cookies } from 'next/headers';
import type { Locale } from '@aiyundong/ui';
import { LOCALE_COOKIE } from './cookies';

export async function readLocale(): Promise<Locale> {
  const jar = await cookies();
  return jar.get(LOCALE_COOKIE)?.value === 'en' ? 'en' : 'zh-CN';
}
