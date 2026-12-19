// Locale display names for the language switcher UI.
// Locales themselves are defined in project.inlang/settings.json and
// exposed at runtime via @/paraglide/runtime.js (locales, baseLocale).
export const supportedLocales = [
  'en',
  'zh',
  'bn',
  'ms',
  'th',
  'hi',
  'my',
  'ta',
] as const;
export type AppLocale = (typeof supportedLocales)[number];
export const isAppLocale = (value: unknown): value is AppLocale =>
  typeof value === 'string' && supportedLocales.includes(value as AppLocale);

export const localeNames: Record<AppLocale, string> = {
  en: 'English',
  zh: '简体中文',
  bn: 'বাংলা',
  ms: 'Bahasa Melayu',
  th: 'ไทย',
  hi: 'हिन्दी',
  my: 'မြန်မာ',
  ta: 'தமிழ்',
};

export const localeLanguageNames: Record<AppLocale, string> = {
  en: 'English',
  zh: 'Simplified Chinese',
  bn: 'Bengali',
  ms: 'Malay',
  th: 'Thai',
  hi: 'Hindi',
  my: 'Burmese',
  ta: 'Tamil',
};

const intlLocales: Record<AppLocale, string> = {
  en: 'en-SG',
  zh: 'zh-SG',
  bn: 'bn-BD',
  ms: 'ms-MY',
  th: 'th-TH',
  hi: 'hi-IN',
  my: 'my-MM',
  ta: 'ta-SG',
};

/** Display language never changes business calendar dates or stored ISO values. */
export function intlLocale(locale: string): string {
  return `${intlLocales[isAppLocale(locale) ? locale : 'en']}-u-ca-gregory`;
}
