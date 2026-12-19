import type { EntitlementUnit } from '@/config/hr/leave-entitlements';

import { Toggle } from '../leave-workspace/common';
import { Entry, et, Reason, Select } from './common';
import {
  buildFunding as validateFunding,
  quantityTicks as validateQuantity,
  type FundingDraft,
} from './validation';

export { fundingDraft } from './validation';
export function quantityTicks(v: string, u: EntitlementUnit) {
  try {
    return validateQuantity(v, u);
  } catch (e) {
    throw Error(et(e instanceof Error ? e.message : 'required'));
  }
}
export function buildFunding(
  v: FundingDraft,
  m: 'manual' | 'annual' | 'monthly'
) {
  try {
    return validateFunding(v, m);
  } catch (e) {
    throw Error(et(e instanceof Error ? e.message : 'required'));
  }
}
export function FundingEditor({
  value: v,
  onChange,
  mode,
  locked,
}: {
  value: FundingDraft;
  onChange: (v: FundingDraft) => void;
  mode: 'manual' | 'annual' | 'monthly';
  locked: boolean;
}) {
  const set = <K extends keyof FundingDraft>(key: K, value: FundingDraft[K]) =>
    onChange({ ...v, [key]: value });
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <Toggle
        label={et('useLots')}
        checked={v.enabled}
        disabled={locked}
        onChange={(enabled) => !locked && set('enabled', enabled)}
      />
      {locked && (
        <p className="text-muted-foreground text-sm">
          {et('fundingKindFrozen')}
        </p>
      )}
      {v.enabled && (
        <>
          <p className="text-muted-foreground text-sm">{et('unitsSeparate')}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="quantityUnit"
              value={v.unit}
              disabled={locked}
              onChange={(u) =>
                onChange({
                  ...v,
                  unit: u as EntitlementUnit,
                  amount: '',
                  cap: '',
                })
              }
            >
              <option value="minute">{et('unit.minute')}</option>
              <option value="day">{et('unit.day')}</option>
            </Select>
            <Entry
              label="grantStart"
              type="date"
              value={v.start}
              onChange={(x) => set('start', x)}
              required
            />
            {mode !== 'manual' && (
              <Entry
                label="grantQuantity"
                type="number"
                min={0}
                step={v.unit === 'day' ? 0.5 : 1}
                value={v.amount}
                onChange={(x) => set('amount', x)}
                required
              />
            )}
            <Select
              label="automaticExpiry"
              value={v.expiry}
              onChange={(x) => set('expiry', x as FundingDraft['expiry'])}
            >
              {(
                ['none', 'calendar_year_end', 'months_after_grant'] as const
              ).map((x) => (
                <option key={x} value={x}>
                  {et('expiry.' + x)}
                </option>
              ))}
            </Select>
            {v.expiry === 'months_after_grant' && (
              <Entry
                label="expiryMonths"
                type="number"
                min={1}
                step={1}
                value={v.months}
                onChange={(x) => set('months', x)}
                required
              />
            )}
            <Select
              label="sourceKind"
              value={v.source}
              onChange={(x) => set('source', x as FundingDraft['source'])}
            >
              {(
                [
                  'manual_confirmation',
                  'public_holiday',
                  'approved_ph_work',
                ] as const
              ).map((x) => (
                <option key={x} value={x}>
                  {et('source.' + x)}
                </option>
              ))}
            </Select>
            <Entry
              label="electionGroup"
              value={v.group}
              onChange={(x) => set('group', x)}
              required
            />
          </div>
          <Reason
            label="applicabilityNote"
            value={v.note}
            onChange={(x) => set('note', x)}
          />
          <Toggle
            label={et('carryEnabled')}
            checked={v.carry}
            onChange={(x) => set('carry', x)}
          />
          {v.carry && (
            <div className="space-y-4">
              <p className="text-muted-foreground text-sm">
                {et('carryRuleHelp')}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Entry
                  label="carryPercent"
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={v.ratio}
                  onChange={(x) => set('ratio', x)}
                  required
                />
                <Entry
                  label="carryValidMonths"
                  type="number"
                  min={1}
                  step={1}
                  value={v.validMonths}
                  onChange={(x) => set('validMonths', x)}
                  required
                />
                <Entry
                  label="carryGenerations"
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={v.generations}
                  onChange={(x) => set('generations', x)}
                  required
                />
                <Toggle
                  label={et('carryUnlimited')}
                  checked={v.unlimited}
                  onChange={(x) => set('unlimited', x)}
                />
                {!v.unlimited && (
                  <Entry
                    label="carryCap"
                    type="number"
                    min={0}
                    step={v.unit === 'day' ? 0.5 : 1}
                    value={v.cap}
                    onChange={(x) => set('cap', x)}
                    required
                  />
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
