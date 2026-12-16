import 'server-only';
import { readLocale } from '../locale';
import { dictionaries, makeT, type DictKey, type Locale, type Translate } from './index';

export async function getI18n(): Promise<{ locale: Locale; t: Translate }> {
  const locale = await readLocale();
  return { locale, t: makeT(locale) };
}

export function dictFor(locale: Locale) {
  return dictionaries[locale];
}

/** `generateMetadata` for a page whose title is one dictionary key. */
export function pageTitle(key: DictKey) {
  return async () => ({ title: (await getI18n()).t(key) });
}
