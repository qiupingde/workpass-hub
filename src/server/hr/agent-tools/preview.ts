import { hrDictionary } from '@/server/hr/localized-text';

import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';

import { hrFieldLabel, type HrLocale } from '../error-localization';
import { referenceFor, Row } from './records';

export function previewFields(
  locale: HrLocale,
  snapshot: Record<string, unknown>,
  data: Record<string, unknown>,
  entity?: string
) {
  const money = (value: unknown) =>
    'S$' +
    displayNumber(Number(value) / 100, intlLocale(locale), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const fields: {
    label: string;
    value: string;
    name: string;
    enumValue?: string;
  }[] = [];
  const visit = (object: Record<string, unknown>, prefix = '') => {
    for (const [key, value] of Object.entries(object)) {
      if (
        [
          'version',
          'advanceVersion',
          'idempotencyKey',
          'review',
          '__attachmentId',
        ].includes(key) ||
        value == null
      )
        continue;
      const path = prefix ? prefix + '.' + key : key;
      if (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((v) => v && typeof v === 'object' && !Array.isArray(v))
      ) {
        value.forEach((v, index) => visit(v, path + '.' + index));
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        visit(value as Record<string, unknown>, path);
        continue;
      }
      const relation = (
        {
          personId: 'people',
          siteId: 'sites',
          applicationId: 'applications',
          payrollId: 'payrolls',
          advanceId: 'advances',
          id: entity,
        } as Record<string, string | undefined>
      )[key];
      const row = relation
        ? ((snapshot[relation] ?? []) as Row[]).find((r) => r.id === value)
        : null;
      let display = row
        ? referenceFor(snapshot, relation!, row).label
        : typeof value === 'object'
          ? JSON.stringify(value, null, 2)
          : String(value);
      if (['foremanUserId', 'assigneeUserId'].includes(key)) {
        const member = ((snapshot.members ?? []) as Row[]).find(
          (m) => m.userId === value
        );
        if (member) display = String(member.name || member.email);
      }
      if (key === 'tagIds' && Array.isArray(value))
        display =
          value
            .map(
              (id) =>
                ((snapshot.tags ?? []) as Row[]).find((t) => t.id === id)
                  ?.name || id
            )
            .join(' · ') || '—';
      if (key.endsWith('Cents')) display = money(value);
      if (
        [
          'status',
          'role',
          'method',
          'type',
          'kind',
          'gender',
          'origin',
        ].includes(key)
      ) {
        const dict = hrDictionary(locale);
        display =
          dict['hr.status.' + value] ||
          dict['hr.role.' + value] ||
          dict['hr.record.' + value] ||
          display;
      }
      fields.push({
        label: hrFieldLabel(path, locale),
        name: path,
        value: display,
        ...([
          'status',
          'role',
          'method',
          'type',
          'kind',
          'gender',
          'origin',
        ].includes(key)
          ? { enumValue: String(value) }
          : {}),
      });
    }
  };
  visit(data);
  return fields;
}
