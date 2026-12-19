import { useState } from 'react';

import type {
  EntitlementAccountSummary,
  EntitlementMaintenanceInput,
  EntitlementMaintenancePreview,
} from '@/config/hr/leave-entitlements';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { CycleCard } from './accounts';
import {
  Blockers,
  ErrorNotice,
  et,
  Notice,
  Qty,
  QueryBody,
  Reason,
  Select,
} from './common';
import { useEntitlementPreview } from './preview';
import {
  useEntitlementQuery,
  useEntitlementWrite,
  type EntitlementContext,
} from './use-entitlements';

function Editor({
  ctx,
  account: a,
}: {
  ctx: EntitlementContext;
  account: EntitlementAccountSummary;
}) {
  const [year, setYear] = useState(''),
    [reason, setReason] = useState('');
  const input: EntitlementMaintenanceInput = {
      accountId: a.id,
      ...(year ? { settleYear: Number(year) } : {}),
    },
    preview = useEntitlementPreview<EntitlementMaintenancePreview>(
      ctx,
      'maintenance.preview',
      input
    ),
    write = useEntitlementWrite(),
    d = preview.current;
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">
        {et('maintenance')} · {a.personName} ·{' '}
        {configuredText(a.policyName, a.policyNameTranslations, getLocale())}
      </h2>
      <Notice>{et('maintenanceHelp')}</Notice>
      <Select label="maintenanceKind" value={year} onChange={setYear}>
        <option value="">{et('expiryOnly')}</option>
        {a.settlementDueYears.map((y) => (
          <option key={y} value={y}>
            {et('settleYear')} {y}
          </option>
        ))}
      </Select>
      <Button
        disabled={
          !a.canMaintain || preview.isPending || write.busy || write.unresolved
        }
        onClick={() => preview.mutate()}
      >
        {et('preview')}
      </Button>
      <ErrorNotice error={preview.error} />
      {d && (
        <div className="space-y-4 rounded border p-4">
          <p>
            {et('asOf')}: {d.asOf} · {et('expired')}:{' '}
            <Qty ticks={d.expiryTicks} unit={a.unit} /> · {et('carried')}:{' '}
            <Qty ticks={d.carryTicks} unit={a.unit} />
          </p>
          <p>
            {et('carriedImmediatelyExpired')}:{' '}
            <Qty ticks={d.carriedImmediatelyExpiredTicks} unit={a.unit} />
          </p>
          {d.carryValidFrom && (
            <p>
              {et('carryValidity')}: {d.carryValidFrom} →{' '}
              {d.carryExpiresOn || et('noExpiry')}
            </p>
          )}
          {d.cycle && (
            <>
              <Notice>{et('frozenCycle')}</Notice>
              <CycleCard cycle={d.cycle} unit={a.unit} />
            </>
          )}
          <Blockers items={d.blockers} />
          <details>
            <summary>{et('affectedLots')}</summary>
            <ul className="space-y-2 pt-2">
              {d.items.map((i) => (
                <li key={i.lotId} className="rounded border p-2">
                  {i.lotId} · {et('expired')}:{' '}
                  <Qty ticks={i.expireTicks} unit={a.unit} /> · {et('carried')}:{' '}
                  <Qty ticks={i.carryTicks} unit={a.unit} />
                </li>
              ))}
            </ul>
          </details>
          <Reason value={reason} onChange={setReason} />
          <Button
            disabled={
              !d.canApply || !reason.trim() || write.busy || write.unresolved
            }
            onClick={() =>
              void write
                .run('maintenance.apply', {
                  ...input,
                  fingerprint: d.fingerprint,
                  reason,
                })
                .catch(() => {})
            }
          >
            {et('applyMaintenance')}
          </Button>
        </div>
      )}
    </section>
  );
}
export function Maintenance({
  ctx,
  id,
}: {
  ctx: EntitlementContext;
  id: string;
}) {
  const q = useEntitlementQuery<EntitlementAccountSummary>(ctx, 'account', {
    id,
  });
  return (
    <QueryBody query={q}>
      {(a) => <Editor key={a.id + ':' + a.version} ctx={ctx} account={a} />}
    </QueryBody>
  );
}
