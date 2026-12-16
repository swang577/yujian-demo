export type Locale = 'zh-CN' | 'en';

export type LocalizedText = {
  'zh-CN': string;
  en: string;
};

export function pickText(locale: Locale, text: LocalizedText): string {
  return text[locale];
}
