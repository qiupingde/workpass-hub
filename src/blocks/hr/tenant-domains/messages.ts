import { tDynamic } from '@/core/i18n/dynamic';
import { intlLocale } from '@/config/locale';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';

export const domainMessage = (key: string) => tDynamic('hr.domains.' + key);

export function domainTimestamp(value: number | null | undefined) {
  if (!value) return domainMessage('never');
  return displayDateTimeFormat(intlLocale(getLocale()), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
