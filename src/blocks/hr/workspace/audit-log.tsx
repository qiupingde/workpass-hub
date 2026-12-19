import { useState } from 'react';

import { tDynamic } from '@/core/i18n/dynamic';
import {
  hrEventMessageKey,
  hrFieldLabel,
  hrSystemText,
} from '@/lib/hr-display';
import { ChoiceField } from '@/components/hr/choice-field';
import { RecordGrid } from '@/components/hr/record-grid';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { choiceLabels, money, parseDetails, stamp, t } from './helpers';
import { Panel } from './primitives';
import { snapshotValue } from './record-detail';
import { AuditEntry } from './types';

export function AuditLog({
  entries,
  personName,
  actorName,
}: {
  entries: AuditEntry[];
  personName: (id: string) => string;
  actorName: (id: string | null) => string;
}) {
  const [query, setQuery] = useState('');
  const [entity, setEntity] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState<AuditEntry | null>(null);
  const date = (n: number) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Singapore',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(n));
  const label = (e: AuditEntry) => {
    const m = tDynamic(hrEventMessageKey(e.action));
    return m.startsWith('hr.')
      ? t('source.' + e.entityType) + ' · ' + t('updated')
      : m;
  };
  const rows = entries
    .filter(
      (e) =>
        (!entity || e.entityType === entity) &&
        (!from || date(e.recordedAt) >= from) &&
        (!to || date(e.recordedAt) <= to) &&
        (!query ||
          (
            label(e) +
            ' ' +
            (e.personId ? personName(e.personId) : '') +
            ' ' +
            (e.actorName || actorName(e.actorUserId)) +
            ' ' +
            e.reason +
            ' ' +
            e.beforeJson +
            ' ' +
            e.afterJson
          )
            .toLowerCase()
            .includes(query.toLowerCase()))
    )
    .sort((a, b) => b.recordedAt - a.recordedAt);
  const flatten = (
    input: Record<string, unknown>,
    prefix = ''
  ): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(input).flatMap(([k, v]) => {
        if (
          [
            'id',
            'companyId',
            'createdAt',
            'updatedAt',
            'version',
            'createdBy',
            'storageKey',
            'sha256',
            'readiness',
            'fingerprint',
            'requestKey',
          ].includes(k)
        )
          return [];
        const path = prefix ? prefix + '.' + k : k;
        if (k.endsWith('Json') && typeof v === 'string') {
          try {
            return Object.entries(flatten(JSON.parse(v), path));
          } catch {}
        }
        if (v && typeof v === 'object')
          return Object.entries(flatten(v as Record<string, unknown>, path));
        return [[path, v]];
      })
    );
  const before = selected ? flatten(parseDetails(selected.beforeJson)) : {};
  const after = selected ? flatten(parseDetails(selected.afterJson)) : {};
  const keys = Array.from(
    new Set([...Object.keys(before), ...Object.keys(after)])
  ).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  const display = (path: string, value: unknown) => {
    if (value == null || value === '') return '—';
    const k = path.split('.').at(-1)!;
    if (k.endsWith('Cents')) return money(Number(value));
    if (k === 'personId') return personName(String(value));
    if (k.endsWith('UserId')) return actorName(String(value));
    return snapshotValue(k, value);
  };
  return (
    <>
      <Panel title={t('audit')} description={t('auditHelp')}>
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_180px_180px_180px]">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t('searchAudit')}
            placeholder={t('searchAudit')}
          />
          <div className="sm:col-span-2 xl:col-span-4">
            <ChoiceField
              label={t('entityType')}
              value={entity}
              required
              options={[
                { value: '', label: t('allTypes') },
                ...Array.from(new Set(entries.map((e) => e.entityType)))
                  .sort()
                  .map((v) => ({ value: v, label: t('source.' + v) })),
              ]}
              onChange={setEntity}
              labels={choiceLabels()}
              inlineLimit={30}
            />
          </div>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            {t('from')}
            <Input
              type="date"
              aria-label={t('from')}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            {t('to')}
            <Input
              type="date"
              aria-label={t('to')}
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
        <RecordGrid
          rows={rows}
          emptyText={t('emptyAudit')}
          columns={[
            {
              header: t('recordedAt'),
              cell: (r) => (
                <span className="text-xs whitespace-nowrap">
                  {stamp(r.recordedAt)}
                </span>
              ),
            },
            {
              header: t('field.personId'),
              cell: (r) =>
                r.personId ? personName(r.personId) : t('companyRecord'),
            },
            { header: t('changeAction'), cell: (r) => label(r) },
            {
              header: t('actor'),
              cell: (r) => r.actorName || actorName(r.actorUserId),
            },
            {
              header: t('field.reason'),
              cell: (r) => (
                <span className="text-muted-foreground text-xs">
                  {hrSystemText(r.reason) || '—'}
                </span>
              ),
            },
            {
              header: t('actions'),
              cell: (r) => (
                <button className="hr-action" onClick={() => setSelected(r)}>
                  {t('compareChanges')}
                </button>
              ),
            },
          ]}
        />
      </Panel>
      {selected && (
        <Dialog
          open
          onOpenChange={(o) => {
            if (!o) setSelected(null);
          }}
        >
          <DialogContent className="hr-dialog max-h-[88dvh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle>{t('compareChanges')}</DialogTitle>
              <DialogDescription>
                {stamp(selected.recordedAt)} ·{' '}
                {selected.actorName || actorName(selected.actorUserId)} ·{' '}
                {label(selected)}
              </DialogDescription>
            </DialogHeader>
            {selected.reason && (
              <p className="bg-accent rounded-lg p-3 text-sm">
                {t('field.reason')}: {hrSystemText(selected.reason)}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="p-3">{t('changedField')}</th>
                    <th className="p-3">{t('beforeChange')}</th>
                    <th className="p-3">{t('afterChange')}</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k} className="border-b align-top">
                      <td className="text-muted-foreground p-3 text-xs">
                        {hrFieldLabel(k)}
                      </td>
                      <td className="max-w-64 bg-red-50/30 p-3 break-words">
                        {display(k, before[k])}
                      </td>
                      <td className="max-w-64 bg-emerald-50/40 p-3 break-words">
                        {display(k, after[k])}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!keys.length && (
                <p className="text-muted-foreground p-5 text-sm">
                  {t('noFieldChanges')}
                </p>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
