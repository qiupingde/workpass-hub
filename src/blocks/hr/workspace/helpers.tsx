import { tDynamic } from '@/core/i18n/dynamic';
import { intlLocale } from '@/config/locale';
import {
  displayDateTimeFormat,
  displayNumber,
  displayNumberFormat,
} from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { type FormField } from '@/components/hr/record-form';

export const CASE_TRANSITIONS: Record<string, string[]> = {
  draft: ['submitted', 'ipa_approved', 'withdrawn'],
  submitted: ['ipa_approved', 'rejected', 'withdrawn'],
  ipa_approved: ['preparing', 'issued', 'withdrawn'],
  preparing: ['issued', 'withdrawn'],
  issued: ['card_received', 'closed'],
  card_received: ['closed'],
  rejected: ['closed'],
  withdrawn: ['closed'],
  closed: [],
};

export const t = (key: string) => tDynamic('hr.' + key);

/** Shared labels for the map/address picker (sites and attendance fences). */
export const mapLabels = () => ({
  address: t('field.address'),
  latitude: t('map.latitude'),
  longitude: t('map.longitude'),
  search: t('map.search'),
  searchButton: t('map.searchButton'),
  searchEmpty: t('map.searchEmpty'),
  help: t('map.help'),
  unavailable: t('map.unavailable'),
  loading: t('map.loading'),
  outside: t('map.outsideSingapore'),
  incomplete: t('map.incomplete'),
  clear: t('map.clear'),
  region: t('map.region'),
});

export const choiceLabels = () => ({
  placeholder: t('choice.search'),
  emptyText: t('choice.empty'),
  limitText: t('choice.limit'),
  clearLabel: t('choice.clear'),
});

export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

export const money = (v: number | undefined | null) =>
  'S$' +
  displayNumberFormat(intlLocale(getLocale()), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((v ?? 0) / 100);

export const decimal = (v: number | undefined | null) =>
  v == null ? '' : (v / 100).toFixed(2);

export const cents = (s: string) => Math.round(Number(s || 0) * 100);

/** Blank stays empty; a non-numeric entry is sent as typed so the server
 * rejects it instead of JSON silently turning NaN into null. */
export const optionalNumber = (s: string | undefined | null) =>
  s == null || String(s).trim() === ''
    ? null
    : Number.isFinite(Number(s))
      ? Number(s)
      : String(s);

export const hours = (m: number) =>
  displayNumber(m / 60, intlLocale(getLocale()), {
    maximumFractionDigits: 2,
  });

export const stamp = (ms: number) =>
  displayDateTimeFormat(intlLocale(getLocale()), {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));

export const opts = (values: readonly string[]) =>
  values.map((value) => ({ value, label: t('status.' + value) }));

export const key = () => crypto.randomUUID();

export function parseDetails(
  raw: string | null | undefined
): Record<string, unknown> {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

export const newField = (
  name: string,
  label = name,
  type = 'text',
  value = '',
  required = false
): FormField => ({ name, label: t('field.' + label), type, value, required });
