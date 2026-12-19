import { useState } from 'react';

import type {
  EntitlementAccrualInput,
  EntitlementAccrualPreview,
  EntitlementConfiguration,
  EntitlementGrantInput,
  EntitlementGrantPreview,
} from '@/config/hr/leave-entitlements';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { CycleCard } from './accounts';
import {
  Blockers,
  Entry,
  ErrorNotice,
  et,
  Notice,
  Qty,
  Reason,
  sourceLabel,
  Summary,
} from './common';
import { quantityTicks } from './funding-editor';
import { PersonPicker, PhSourcePicker, PolicyPicker } from './pickers';
import { useEntitlementPreview } from './preview';
import {
  useEntitlementWrite,
  type EntitlementContext,
} from './use-entitlements';
import { entitlementAccrualAccess } from './validation';

export function GrantEditor({
  ctx,
  config,
}: {
  ctx: EntitlementContext;
  config: EntitlementConfiguration;
}) {
  const [personId, setPerson] = useState(''),
    [policyId, setPolicy] = useState(''),
    [amount, setAmount] = useState(''),
    [from, setFrom] = useState(config.today),
    [expiry, setExpiry] = useState(''),
    [reference, setReference] = useState(''),
    [holiday, setHoliday] = useState(''),
    [calculation, setCalculation] = useState(''),
    [basis, setBasis] = useState(''),
    [reason, setReason] = useState(''),
    [error, setError] = useState('');
  const policy = config.policies.find((p) => p.id === policyId),
    sourceKind = policy?.funding.manualSourceKind;
  let ticks = -1;
  try {
    ticks = quantityTicks(amount, policy?.unit ?? 'minute');
  } catch {}
  const input: EntitlementGrantInput = {
    personId,
    policyId,
    ticks,
    validFrom: from,
    expiresOn: expiry || null,
    source:
      sourceKind === 'public_holiday'
        ? { kind: sourceKind, holidayOn: holiday }
        : sourceKind === 'approved_ph_work'
          ? { kind: sourceKind, holidayOn: holiday, calculationId: calculation }
          : { kind: 'manual_confirmation', reference },
    applicabilityBasis: basis,
    reason,
  };
  const preview = useEntitlementPreview<EntitlementGrantPreview>(
      ctx,
      'grant.preview',
      input
    ),
    write = useEntitlementWrite();
  const d = preview.current,
    busy = write.busy || write.unresolved;
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        if (ticks <= 0) {
          setError(et('invalidQuantity'));
          return;
        }
        preview.mutate();
      }}
    >
      <h2 className="text-xl font-semibold">{et('grant')}</h2>
      <Notice>{et('grantHelp')}</Notice>
      <fieldset disabled={busy} className="space-y-4">
        <PersonPicker
          ctx={ctx}
          value={personId}
          onChange={(id) => {
            setPerson(id);
            setCalculation('');
          }}
        />
        <PolicyPicker
          policies={config.policies}
          value={policyId}
          onChange={(id) => {
            setPolicy(id);
            setAmount('');
            setCalculation('');
          }}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Entry
            label="quantity"
            type="number"
            min={policy?.unit === 'day' ? 0.5 : 1}
            step={policy?.unit === 'day' ? 0.5 : 1}
            value={amount}
            onChange={setAmount}
            required
          />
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
        </div>
        {policy && (
          <p>
            {et('quantityUnit')}: {et('unit.' + policy.unit)} ·{' '}
            {et('sourceKind')}: {et('source.' + sourceKind)}
          </p>
        )}
        {sourceKind === 'manual_confirmation' ? (
          <Entry
            label="sourceReference"
            value={reference}
            onChange={setReference}
            required
          />
        ) : (
          <Entry
            label="holidayOn"
            type="date"
            value={holiday}
            onChange={(v) => {
              setHoliday(v);
              setCalculation('');
            }}
            required
          />
        )}
        {sourceKind === 'approved_ph_work' && (
          <PhSourcePicker
            key={personId + holiday}
            ctx={ctx}
            personId={personId}
            holidayOn={holiday}
            value={calculation}
            onChange={setCalculation}
          />
        )}
        <Reason label="applicabilityBasis" value={basis} onChange={setBasis} />
        <Reason value={reason} onChange={setReason} />
        <Button
          type="submit"
          disabled={
            !personId ||
            !policyId ||
            preview.isPending ||
            (sourceKind === 'approved_ph_work' && !calculation)
          }
        >
          {et('preview')}
        </Button>
      </fieldset>
      <ErrorNotice error={error || preview.error} />
      {d && (
        <section className="space-y-4 rounded-xl border p-4">
          <Summary
            rows={[
              [et('person'), d.person.name],
              [
                et('policy'),
                configuredText(
                  d.policy.name,
                  d.policy.nameTranslations,
                  getLocale()
                ) +
                  ' · v' +
                  d.policy.revision,
              ],
              [
                et('quantity'),
                <Qty ticks={d.quantity.ticks} unit={d.quantity.unit} />,
              ],
              [
                et('validity'),
                d.validFrom + ' → ' + (d.expiresOn || et('noExpiry')),
              ],
              [et('source'), sourceLabel(d.source)],
              [
                et('verifiedPh'),
                <Qty ticks={d.source.verifiedRawPhMinutes} unit="minute" />,
              ],
            ]}
          />
          {d.cycle && (
            <>
              <Notice>{et('frozenCycle')}</Notice>
              <CycleCard cycle={d.cycle} unit={d.policy.unit} />
            </>
          )}
          <Blockers items={d.blockers} />
          <Button
            type="button"
            disabled={busy || !d.canConfirm}
            onClick={() =>
              void write
                .run('grant.confirm', { ...input, fingerprint: d.fingerprint })
                .catch(() => {})
            }
          >
            {et('confirmGrant')}
          </Button>
        </section>
      )}
    </form>
  );
}
export function AccrualEditor({
  ctx,
  config,
  initialPersonId,
}: {
  ctx: EntitlementContext;
  config: EntitlementConfiguration;
  initialPersonId?: string;
}) {
  const [selectedPersonId, setPerson] = useState(initialPersonId || ''),
    [policyId, setPolicy] = useState('');
  const access = entitlementAccrualAccess(config, selectedPersonId),
    personId = access.personId,
    policies = config.policies.filter((p) => p.entitlementMode !== 'manual');
  const input: EntitlementAccrualInput = { personId, policyId };
  const preview = useEntitlementPreview<EntitlementAccrualPreview>(
      ctx,
      'accrual.preview',
      input
    ),
    write = useEntitlementWrite(),
    d = preview.current;
  return (
    <section className="space-y-5">
      <h2 className="text-xl font-semibold">{et('accrual')}</h2>
      <Notice>{et('accrualHelp')}</Notice>
      {access.canChoosePerson ? (
        <PersonPicker ctx={ctx} value={personId} onChange={setPerson} />
      ) : (
        <Notice>{et('ownAccrualHelp')}</Notice>
      )}
      <PolicyPicker policies={policies} value={policyId} onChange={setPolicy} />
      <Button
        disabled={
          !access.allowed ||
          !personId ||
          !policies.some((p) => p.id === policyId) ||
          preview.isPending ||
          write.busy ||
          write.unresolved
        }
        onClick={() => preview.mutate()}
      >
        {et('preview')}
      </Button>
      <ErrorNotice error={preview.error} />
      {d && (
        <section className="space-y-3 rounded border p-4">
          <p>
            {d.person.name} · {d.asOf} · {et('accrualDue')}:{' '}
            <Qty ticks={d.totalTicks} unit={d.policy.unit} />
          </p>
          <Blockers items={d.blockers} />
          <ul className="max-h-96 space-y-2 overflow-auto">
            {d.periods.map((p) => (
              <li key={p.key} className="rounded border p-2">
                {p.key} · <Qty ticks={p.ticks} unit={d.policy.unit} /> ·{' '}
                {p.validFrom} → {p.expiresOn || et('noExpiry')}{' '}
                {p.immediatelyExpired && et('immediatelyExpired')}
              </li>
            ))}
          </ul>
          <Button
            disabled={
              !access.allowed || !d.canApply || write.busy || write.unresolved
            }
            onClick={() =>
              void write
                .run('accrual.apply', { ...input, fingerprint: d.fingerprint })
                .catch(() => {})
            }
          >
            {et('applyAccrual')}
          </Button>
        </section>
      )}
    </section>
  );
}
