import { useEffect, useRef, useState } from 'react';

import type {
  PayrollSettlementPolicyDefinition as Definition,
  PayrollPremiumBucket,
  PayrollSettlementPolicy,
} from '@/config/hr/payroll-settlement';
import { previewPayrollSettlement } from '@/lib/hr-payroll-settlement-client';
import { Button } from '@/components/ui/button';

import {
  Entry,
  ErrorNotice,
  Issues,
  Note,
  Notice,
  pt,
  Select,
  Toggle,
} from './common';
import { emptyRate, MoneyInput, RateFields, RoundSelect } from './fields';
import {
  usePayrollReadGuard,
  usePayrollWrite,
  type PayrollContext,
} from './use-payroll';
import { policyErrors } from './validation';

const initial = (): Definition => ({
  name: '',
  effectiveFrom: '',
  effectiveUntil: null,
  applicabilityNote: '',
  currency: 'SGD',
  timeBasis: 'canonical',
  actualDateAllocation: 'earliest_first',
  base: {
    kind: 'monthly_salary',
    amountCents: NaN,
    proration: 'calendar_days',
    eligibleDays: 'confirmed_employment',
    rounding: 'half_up',
  },
  premiumRates: [],
  deductions: {
    kind: 'explicit_coverage',
    unpaidLeave: { enabled: false, rate: null },
    absence: { enabled: false, rate: null },
    normalAdjustment: { kind: 'ignore_for_monthly_salary' },
    unit: 'minute',
    overlapPriority: 'unpaid_leave_first',
  },
  allowances: { basis: 'confirmed_statements', rounding: 'half_up' },
});
export function PayrollPolicyEditor({
  ctx,
  personId,
  policy,
  onClose,
}: {
  ctx: PayrollContext;
  personId: string;
  policy: PayrollSettlementPolicy | null;
  onClose: () => void;
}) {
  const [d, setD] = useState<Definition>(() =>
      policy ? structuredClone(policy.definition) : initial()
    ),
    [tested, setTested] = useState(false),
    [applicable, setApplicable] = useState(false),
    [errors, setErrors] = useState<string[]>([]),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  const ops = usePayrollWrite(),
    guard = usePayrollReadGuard(ctx, 'policy'),
    alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    []
  );
  const change = (v: Definition) => {
    setD(v);
    setTested(false);
    setErrors([]);
    setApplicable(false);
  };
  const update = (v: Partial<Definition>) => change({ ...d, ...v });
  const test = async () => {
    const e = policyErrors(d);
    setErrors(e);
    if (e.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = await previewPayrollSettlement(ctx.companyId, 'policy.test', {
        definition: d,
      });
      if (alive.current) {
        setTested(r.valid);
        setErrors(r.issues.map((x) => x.code));
      }
    } catch (e) {
      if (alive.current) {
        setError(e);
        guard(e);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const save = async () => {
    const e = policyErrors(d);
    setErrors(e);
    if (e.length || !tested) return;
    try {
      await ops.run('policy.save', {
        personId,
        definition: d,
        ...(policy ? { id: policy.id, version: policy.version } : {}),
      });
    } catch (e) {
      if (alive.current) setError(e);
    }
  };
  const available: PayrollPremiumBucket[] =
    d.timeBasis === 'canonical'
      ? ['canonical_overtime']
      : ['early_ot', 'late_ot', 'rest_day', 'public_holiday'];
  return (
    <fieldset
      disabled={busy || ops.busy || ops.unresolved}
      className="space-y-5 rounded-xl border p-5"
    >
      <h2 className="text-xl font-semibold">
        {pt(policy ? 'editPolicy' : 'newPolicy')}
      </h2>
      {policy?.status === 'published' && <Notice>{pt('publishedCopy')}</Notice>}
      <ErrorNotice error={error} />
      <Issues codes={errors} />
      <div className="grid gap-4 md:grid-cols-3">
        <Entry
          label="policyName"
          value={d.name}
          onChange={(name) => update({ name })}
          required
        />
        <Entry
          label="effectiveFrom"
          type="date"
          value={d.effectiveFrom}
          onChange={(effectiveFrom) => update({ effectiveFrom })}
          required
        />
        <Entry
          label="effectiveUntil"
          type="date"
          value={d.effectiveUntil ?? ''}
          onChange={(effectiveUntil) =>
            update({ effectiveUntil: effectiveUntil || null })
          }
        />
      </div>
      <Note
        label="applicabilityNote"
        value={d.applicabilityNote}
        onChange={(applicabilityNote) => update({ applicabilityNote })}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Select
          label="timeBasis"
          value={d.timeBasis}
          onChange={(v) => {
            const timeBasis = v as Definition['timeBasis'];
            update({
              timeBasis,
              premiumRates: [],
              deductions:
                d.deductions.kind === 'explicit_coverage'
                  ? {
                      ...d.deductions,
                      normalAdjustment: { kind: 'ignore_for_monthly_salary' },
                    }
                  : d.deductions,
            });
          }}
        >
          {['canonical', 'rich_counted', 'confirmed_adjusted'].map((x) => (
            <option key={x} value={x}>
              {pt(x)}
            </option>
          ))}
        </Select>
        <Select
          label="allocationOrder"
          value={d.actualDateAllocation}
          onChange={(v) =>
            update({
              actualDateAllocation: v as Definition['actualDateAllocation'],
            })
          }
        >
          {['earliest_first', 'latest_first'].map((x) => (
            <option key={x} value={x}>
              {pt(x)}
            </option>
          ))}
        </Select>
      </div>
      <Notice>{pt('basisHelp')}</Notice>
      <Select
        label="baseKind"
        value={d.base.kind}
        onChange={(v) =>
          update(
            v === 'normal_time'
              ? {
                  base: {
                    kind: 'normal_time',
                    unit: 'hour',
                    rate: emptyRate(),
                  },
                  deductions: { kind: 'not_applicable_to_normal_time' },
                }
              : { base: initial().base, deductions: initial().deductions }
          )
        }
      >
        <option value="monthly_salary">{pt('monthly_salary')}</option>
        <option value="normal_time">{pt('normal_time')}</option>
      </Select>
      {d.base.kind === 'monthly_salary' ? (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <MoneyInput
              label="monthlyAmount"
              value={d.base.amountCents}
              onChange={(amountCents) =>
                d.base.kind === 'monthly_salary' &&
                update({ base: { ...d.base, amountCents } })
              }
            />
            <RoundSelect
              value={d.base.rounding}
              onChange={(rounding) =>
                d.base.kind === 'monthly_salary' &&
                update({ base: { ...d.base, rounding } })
              }
            />
          </div>
          <Notice>{pt('monthlyHelp')}</Notice>
        </>
      ) : (
        <>
          <Select
            label="unit"
            value={d.base.unit}
            onChange={(unit) =>
              d.base.kind === 'normal_time' &&
              update({ base: { ...d.base, unit: unit as 'hour' | 'minute' } })
            }
          >
            <option value="minute">{pt('minute')}</option>
            <option value="hour">{pt('hour')}</option>
          </Select>
          <RateFields
            value={d.base.rate}
            onChange={(rate) =>
              d.base.kind === 'normal_time' &&
              update({ base: { ...d.base, rate } })
            }
          />
          <Notice>{pt('hourlyHelp')}</Notice>
        </>
      )}
      <h3 className="font-semibold">{pt('premiumRates')}</h3>
      <Notice>{pt('premiumHelp')}</Notice>
      {d.premiumRates.map((x, i) => (
        <section key={x.bucket} className="space-y-3 rounded border p-3">
          <div className="flex justify-between">
            <strong>{pt(x.bucket)}</strong>
            <Button
              variant="ghost"
              onClick={() =>
                update({
                  premiumRates: d.premiumRates.filter((_, j) => j !== i),
                })
              }
            >
              {pt('remove')}
            </Button>
          </div>
          <Select
            label="unit"
            value={x.unit}
            onChange={(unit) =>
              update({
                premiumRates: d.premiumRates.map((r, j) =>
                  j === i ? { ...r, unit: unit as 'hour' | 'minute' } : r
                ),
              })
            }
          >
            <option value="minute">{pt('minute')}</option>
            <option value="hour">{pt('hour')}</option>
          </Select>
          <RateFields
            value={x.rate}
            onChange={(rate) =>
              update({
                premiumRates: d.premiumRates.map((r, j) =>
                  j === i ? { ...r, rate } : r
                ),
              })
            }
          />
        </section>
      ))}
      <div className="flex flex-wrap gap-2">
        {available
          .filter((x) => !d.premiumRates.some((r) => r.bucket === x))
          .map((bucket) => (
            <Button
              key={bucket}
              variant="outline"
              onClick={() =>
                update({
                  premiumRates: [
                    ...d.premiumRates,
                    { bucket, unit: 'hour', rate: emptyRate() },
                  ],
                })
              }
            >
              {pt('add')} {pt(bucket)}
            </Button>
          ))}
      </div>
      {d.deductions.kind === 'explicit_coverage' && (
        <DeductionFields d={d} onChange={change} />
      )}
      {d.deductions.kind === 'explicit_coverage' && (
        <section className="space-y-3 rounded border p-4">
          <Toggle
            checked={!!d.rosterUnpaid}
            onChange={(enabled) =>
              update({
                rosterUnpaid: enabled
                  ? {
                      attribution: 'business_date',
                      rateDate: 'business_date',
                      roundingScope: 'per_request_business_date',
                    }
                  : undefined,
              })
            }
            label={pt('rosterUnpaidPreset')}
          />
          <Notice>{pt('rosterUnpaidPresetHelp')}</Notice>
        </section>
      )}
      <RoundSelect
        value={d.allowances.rounding}
        onChange={(rounding) =>
          update({ allowances: { ...d.allowances, rounding } })
        }
      />
      <Notice>{pt('allowanceRoundHelp')}</Notice>
      <Toggle
        checked={applicable}
        onChange={setApplicable}
        label={pt('reviewPolicy')}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          disabled={busy || ops.busy || ops.unresolved}
          onClick={() => void test()}
        >
          {pt('testPolicy')}
        </Button>
        <Button
          disabled={
            !tested || !applicable || busy || ops.busy || ops.unresolved
          }
          onClick={() => void save()}
        >
          {pt('saveDraft')}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {pt('back')}
        </Button>
      </div>
      {tested && <Notice>{pt('structureValid')}</Notice>}
    </fieldset>
  );
}
function DeductionFields({
  d,
  onChange,
}: {
  d: Definition;
  onChange: (v: Definition) => void;
}) {
  const x = d.deductions;
  if (x.kind !== 'explicit_coverage') return null;
  const upd = (v: Partial<typeof x>) =>
    onChange({ ...d, deductions: { ...x, ...v } });
  return (
    <section className="space-y-4 rounded border p-4">
      <h3>{pt('deductionRules')}</h3>
      <Select
        label="unit"
        value={x.unit}
        onChange={(unit) => upd({ unit: unit as 'hour' | 'minute' })}
      >
        <option value="minute">{pt('minute')}</option>
        <option value="hour">{pt('hour')}</option>
      </Select>
      {(['unpaidLeave', 'absence'] as const).map((k) => (
        <div key={k} className="space-y-3">
          <Toggle
            checked={x[k].enabled}
            disabled={
              k === 'absence' && x.normalAdjustment.kind === 'deduct_with_rate'
            }
            onChange={(enabled) =>
              upd({ [k]: { enabled, rate: enabled ? emptyRate() : null } })
            }
            label={pt(k)}
          />
          {x[k].enabled && x[k].rate && (
            <RateFields
              value={x[k].rate!}
              onChange={(rate) => upd({ [k]: { enabled: true, rate } })}
            />
          )}
        </div>
      ))}
      {d.timeBasis === 'confirmed_adjusted' && (
        <>
          <Select
            label="normalAdjustment"
            value={x.normalAdjustment.kind}
            onChange={(kind) =>
              upd({
                normalAdjustment:
                  kind === 'deduct_with_rate'
                    ? { kind, rate: emptyRate() }
                    : { kind: 'ignore_for_monthly_salary' },
                ...(kind === 'deduct_with_rate'
                  ? { absence: { enabled: false, rate: null } }
                  : {}),
              })
            }
          >
            <option value="ignore_for_monthly_salary">
              {pt('ignore_for_monthly_salary')}
            </option>
            <option value="deduct_with_rate">{pt('deduct_with_rate')}</option>
          </Select>
          {x.normalAdjustment.kind === 'deduct_with_rate' && (
            <RateFields
              value={x.normalAdjustment.rate}
              onChange={(rate) =>
                upd({ normalAdjustment: { kind: 'deduct_with_rate', rate } })
              }
            />
          )}
        </>
      )}
      <Notice>{pt('deductionHelp')}</Notice>
    </section>
  );
}
