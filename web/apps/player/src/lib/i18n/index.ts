import { en } from './en';
import { zhCN, type DictKey } from './zh-CN';

export type Locale = 'zh-CN' | 'en';
export type { DictKey };

export function isLocale(value: unknown): value is Locale {
  return value === 'zh-CN' || value === 'en';
}

export const dictionaries: Record<Locale, Record<DictKey, string>> = { 'zh-CN': zhCN, en };

export type Translate = (key: DictKey, vars?: Record<string, string | number>) => string;

export function makeT(locale: Locale): Translate {
  return translateWith(dictionaries[locale]);
}

export function translateWith(dict: Record<DictKey, string>): Translate {
  return (key, vars) => {
    const template = dict[key] ?? key;
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
  };
}
