import { useState } from 'react';

import type {
  EntitlementConfiguration,
  EntitlementPage,
  LegacyEntitlementPolicy,
  LegacyEntitlementTransferInput,
  LegacyEntitlementTransferPreview,
} from '@/config/hr/leave-entitlements';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import {
  Blockers,
  Entry,
  ErrorNotice,
  et,
  Notice,
  Pager,
  Qty,
  QueryBody,
  Reason,
  Select,
} from './common';
import { PersonPicker, PolicyPicker } from './pickers';
import { useEntitlementPreview } from './preview';
import {
  useEntitlementQuery,
  useEntitlementWrite,
  type EntitlementContext,
} from './use-entitlements';

function LegacyPicker({
  ctx,
  personId,
  value,
  onChange,
}: {
  ctx: EntitlementContext;
  personId: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [page, setPage] = useState(1),
    q = useEntitlementQuery<EntitlementPage<LegacyEntitlementPolicy>>(
      ctx,
      'legacyPolicies',
      { personId, page: String(page), pageSize: '20' },
      !!personId
    );
  return !personId ? null : (
    <QueryBody query={q}>
      {(d) => (
        <div className="space-y-2">
          <Select label="legacyPolicy" value={value} onChange={onChange}>
            <option value="">{et('choose')}</option>
            {d.items.map((p) => (
              <option
                key={p.key}
                value={p.key}
                disabled={!!p.closedToAccountId}
              >
                {configuredText(p.name, p.nameTranslations, getLocale())} ·{' '}
                {p.code}
                {p.closedToAccountId ? ' · ' + et('closed') : ''}
              </option>
            ))}
          </Select>
          <Pager {...d} onPage={setPage} />
        </div>
      )}
    </QueryBody>
  );
}
export function LegacyTransfer({
  ctx,
  config,
}: {
  ctx: EntitlementContext;
  config: EntitlementConfiguration;
}) {
  const [personId, setPerson] = useState(''),
    [legacy, setLegacy] = useState(''),
    [target, setTarget] = useState(''),
    [from, setFrom] = useState(config.today),
    [expiry, setExpiry] = useState(''),
    [start, setStart] = useState(''),
    [reason, setReason] = useState('');
  const input: LegacyEntitlementTransferInput = {
      personId,
      legacyPolicyKey: legacy,
      targetPolicyId: target,
      validFrom: from,
      expiresOn: expiry || null,
      automaticGrantStartOn: start,
      reason,
    },
    preview = useEntitlementPreview<LegacyEntitlementTransferPreview>(
      ctx,
      'legacyTransfer.preview',
      input
    ),
    write = useEntitlementWrite(),
    d = preview.current;
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        preview.mutate();
      }}
    >
      <h2 className="text-xl font-semibold">{et('legacyTransfer')}</h2>
      <Notice>{et('legacyTransferHelp')}</Notice>
      <fieldset className="space-y-4" disabled={write.busy || write.unresolved}>
        <PersonPicker
          ctx={ctx}
          value={personId}
          onChange={(v) => {
            setPerson(v);
            setLegacy('');
          }}
        />
        <LegacyPicker
          key={personId}
          ctx={ctx}
          personId={personId}
          value={legacy}
          onChange={setLegacy}
        />
        <PolicyPicker
          policies={config.policies.filter((p) => p.unit === 'minute')}
          value={target}
          onChange={setTarget}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Entry
            label="validFrom"
            type="date"
            value={from}
            onChange={setFrom}
            required
          />
          <Entry
            label="expiresOn"
            type="date"
            value={expiry}
            onChange={setExpiry}
          />
          <Entry
            label="automaticGrantStart"
            type="date"
            value={start}
            onChange={setStart}
            required
          />
        </div>
        <Reason value={reason} onChange={setReason} />
        <Button
          type="submit"
          disabled={!personId || !legacy || !target || preview.isPending}
        >
          {et('preview')}
        </Button>
      </fieldset>
      <ErrorNotice error={preview.error} />
      {d && (
        <section className="space-y-4 rounded border p-4">
          <p>
            {d.person.name} →{' '}
            {configuredText(
              d.targetPolicy.name,
              d.targetPolicy.nameTranslations,
              getLocale()
            )}{' '}
            · <Qty ticks={d.totalMinutes} unit="minute" />
          </p>
          <Notice>{et('permanentClosure')}</Notice>
          <p>
            {et('automaticGrantStart')}: {d.automaticGrantStartOn}
          </p>
          <Blockers items={d.blockers} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {['year', 'available', 'reserved', 'used', 'accrualDue'].map(
                    (k) => (
                      <th key={k} className="p-2 text-left">
                        {et(k)}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {d.years.map((y) => (
                  <tr key={y.year}>
                    <td className="p-2">{y.year}</td>
                    {[
                      y.availableMinutes,
                      y.reservedMinutes,
                      y.usedMinutes,
                      y.accrualDueMinutes,
                    ].map((n, i) => (
                      <td key={i} className="p-2">
                        <Qty ticks={n} unit="minute" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            type="button"
            disabled={!d.canConfirm || write.busy || write.unresolved}
            onClick={() =>
              void write
                .run('legacyTransfer.confirm', {
                  ...input,
                  fingerprint: d.fingerprint,
                })
                .catch(() => {})
            }
          >
            {et('confirmTransfer')}
          </Button>
        </section>
      )}
    </form>
  );
}
