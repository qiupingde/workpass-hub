import { useState } from 'react';

import type {
  EntitlementPage,
  EntitlementPerson,
  EntitlementPhSourceCandidate,
  EntitlementPolicyReference,
} from '@/config/hr/leave-entitlements';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { stamp, t } from '../workspace/helpers';
import {
  Blockers,
  Entry,
  et,
  Notice,
  Pager,
  Qty,
  QueryBody,
  Select,
} from './common';
import {
  useEntitlementQuery,
  type EntitlementContext,
} from './use-entitlements';

export function PersonPicker({
  ctx,
  value,
  onChange,
}: {
  ctx: EntitlementContext;
  value: string;
  onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1),
    [label, setLabel] = useState('');
  const q = useEntitlementQuery<EntitlementPage<EntitlementPerson>>(
    ctx,
    'people',
    { search, page: String(page), pageSize: '20' }
  );
  return (
    <section className="space-y-3">
      <Entry
        label="personSearch"
        placeholder={t('roster.searchPeople')}
        value={search}
        onChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
      />
      {value && (
        <p className="text-sm">
          {et('selectedPerson')}: {label || value}
        </p>
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="flex flex-wrap gap-2">
              {d.items.map((p) => (
                <Button
                  key={p.id}
                  type="button"
                  variant={value === p.id ? 'default' : 'outline'}
                  onClick={() => {
                    setLabel(p.name);
                    onChange(p.id);
                  }}
                >
                  {p.name} · {p.personCode}
                </Button>
              ))}
            </div>
            <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function PolicyPicker({
  policies,
  value,
  onChange,
  minutesOnly = false,
}: {
  policies: EntitlementPolicyReference[];
  value: string;
  onChange: (id: string) => void;
  minutesOnly?: boolean;
}) {
  return (
    <Select label="policy" value={value} onChange={onChange}>
      <option value="">{et('choose')}</option>
      {policies
        .filter((p) => !minutesOnly || p.unit === 'minute')
        .map((p) => (
          <option key={p.id} value={p.id}>
            {configuredText(p.name, p.nameTranslations, getLocale())} · v
            {p.revision} · {et('unit.' + p.unit)}
          </option>
        ))}
    </Select>
  );
}
export function PhSourcePicker({
  ctx,
  personId,
  holidayOn,
  value,
  onChange,
}: {
  ctx: EntitlementContext;
  personId: string;
  holidayOn: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const q = useEntitlementQuery<EntitlementPage<EntitlementPhSourceCandidate>>(
    ctx,
    'phSources',
    { personId, holidayOn, page: String(page), pageSize: '20' },
    !!personId && !!holidayOn
  );
  if (!personId || !holidayOn) return <Notice>{et('chooseSourceDate')}</Notice>;
  return (
    <QueryBody query={q}>
      {(d) => (
        <div className="space-y-3">
          {!d.items.length && <Notice>{et('noSourceCandidates')}</Notice>}
          {d.items.map((c) => (
            <article
              key={c.calculationId}
              className="space-y-2 rounded border p-3"
            >
              <p>
                {c.businessDate} · {stamp(c.createdAt)} · {et('verifiedPh')}:{' '}
                <Qty ticks={c.verifiedRawPhMinutes} unit="minute" />
              </p>
              {!!c.reasonCodes.length && <Blockers items={c.reasonCodes} />}
              {!c.canSelect && (
                <p className="text-destructive text-sm">
                  {et('sourceUnavailable')}
                </p>
              )}
              <Button
                type="button"
                variant={value === c.calculationId ? 'default' : 'outline'}
                disabled={!c.canSelect}
                onClick={() => onChange(c.calculationId)}
              >
                {value === c.calculationId
                  ? et('selected')
                  : et('selectSource')}
              </Button>
            </article>
          ))}
          <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
        </div>
      )}
    </QueryBody>
  );
}
