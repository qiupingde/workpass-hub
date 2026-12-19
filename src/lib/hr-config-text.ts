import { isAppLocale, type AppLocale } from '@/config/locale';

/** Tenant-authored text: an absent translation always falls back to its original name. */
export function configuredText(
  original: string,
  translations: Partial<Record<AppLocale, string>> | undefined,
  locale: string
): string {
  return (isAppLocale(locale) && translations?.[locale]?.trim()) || original;
}
