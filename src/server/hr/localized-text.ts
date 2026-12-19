import { createHash } from 'node:crypto';

import type { AppLocale } from '@/config/locale';

import bn from '../../../messages/bn.json';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import ms from '../../../messages/ms.json';
import my from '../../../messages/my.json';
import ta from '../../../messages/ta.json';
import th from '../../../messages/th.json';
import zh from '../../../messages/zh.json';

const dictionaries: Record<AppLocale, Record<string, string>> = {
  en,
  zh,
  bn,
  ms,
  th,
  hi,
  my,
  ta,
};

export const hrDictionary = (locale: AppLocale): Record<string, string> =>
  dictionaries[locale];

/** Stable catalogue ID for application-owned text, never for arbitrary exception messages. */
export const hrTextKey = (english: string) =>
  'hr.api.text.' +
  createHash('sha256').update(english).digest('hex').slice(0, 16);

export function localizedHrText(
  locale: AppLocale,
  english: string,
  chinese: string,
  params: Record<string, string | number> = {}
): string {
  const key = hrTextKey(english);
  // The bilingual source is an explicit application allowlist, not a runtime error fallback.
  const template =
    dictionaries[locale][key] ??
    ({ en: english, zh: chinese } as Partial<Record<AppLocale, string>>)[
      locale
    ] ??
    dictionaries.en[key] ??
    english;
  return template.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (token, name) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : token
  );
}
