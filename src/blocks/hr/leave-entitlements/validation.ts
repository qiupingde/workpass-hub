import type {
  EntitlementConfiguration,
  EntitlementFundingDefinition,
  EntitlementUnit,
} from '@/config/hr/leave-entitlements';

import { validDate } from '../roster/validation';

/** A self-service target always follows the current binding, never a URL or an earlier manager selection. */
export function entitlementAccrualAccess(
  config: Pick<EntitlementConfiguration, 'canManage' | 'personId'>,
  selectedPersonId = ''
) {
  return {
    allowed: config.canManage || !!config.personId,
    canChoosePerson: config.canManage,
    personId: config.canManage ? selectedPersonId : (config.personId ?? ''),
  };
}

export interface FundingDraft {
  enabled: boolean;
  unit: EntitlementUnit;
  amount: string;
  start: string;
  expiry: 'none' | 'calendar_year_end' | 'months_after_grant';
  months: string;
  carry: boolean;
  ratio: string;
  cap: string;
  unlimited: boolean;
  validMonths: string;
  generations: string;
  source: EntitlementFundingDefinition['manualSourceKind'];
  group: string;
  note: string;
}
export function fundingDraft(f?: EntitlementFundingDefinition): FundingDraft {
  return {
    enabled: !!f,
    unit: f?.unit ?? 'minute',
    amount: f ? String(f.grantTicks / (f.unit === 'day' ? 2 : 1)) : '',
    start: f?.grantStartOn ?? '',
    expiry: f?.automaticExpiry.kind ?? 'none',
    months:
      f?.automaticExpiry.kind === 'months_after_grant'
        ? String(f.automaticExpiry.months)
        : '',
    carry: f?.carry.enabled ?? false,
    ratio: f ? String(f.carry.ratioBasisPoints / 100) : '',
    cap:
      f?.carry.capTicks != null
        ? String(f.carry.capTicks / (f.unit === 'day' ? 2 : 1))
        : '',
    unlimited: f?.carry.capTicks === null,
    validMonths: f ? String(f.carry.validMonths) : '',
    generations: f ? String(f.carry.maxGenerations) : '',
    source: f?.manualSourceKind ?? 'manual_confirmation',
    group: f?.electionGroup ?? '',
    note: f?.applicabilityNote ?? '',
  };
}
export function quantityTicks(value: string, unit: EntitlementUnit): number {
  if (!value.trim() || !/^\d+(?:\.\d+)?$/.test(value))
    throw Error('invalidQuantity');
  const ticks = Number(value) * (unit === 'day' ? 2 : 1);
  if (!Number.isSafeInteger(ticks) || ticks < 0) throw Error('invalidQuantity');
  return ticks;
}
export function buildFunding(
  v: FundingDraft,
  mode: 'manual' | 'annual' | 'monthly'
): EntitlementFundingDefinition | undefined {
  if (!v.enabled) return undefined;
  const bounded = (s: string, min: number, max: number) => {
    const n = Number(s);
    if (!s.trim() || !Number.isSafeInteger(n) || n < min || n > max)
      throw Error('required');
    return n;
  };
  if (!validDate(v.start) || !v.group.trim() || !v.note.trim())
    throw Error('required');
  const ratio = Math.round(Number(v.ratio) * 100);
  if (
    v.carry &&
    (!/^\d+(?:\.\d{1,2})?$/.test(v.ratio) ||
      !Number.isSafeInteger(ratio) ||
      ratio < 0 ||
      ratio > 10000)
  )
    throw Error('invalidRatio');
  return {
    kind: 'entitlement_lots',
    unit: v.unit,
    grantTicks: mode === 'manual' ? 0 : quantityTicks(v.amount, v.unit),
    grantStartOn: v.start,
    automaticExpiry:
      v.expiry === 'months_after_grant'
        ? { kind: v.expiry, months: bounded(v.months, 1, 120) }
        : { kind: v.expiry },
    carry: {
      enabled: v.carry,
      ratioBasisPoints: v.carry ? ratio : 0,
      capTicks: v.carry
        ? v.unlimited
          ? null
          : quantityTicks(v.cap, v.unit)
        : 0,
      validMonths: v.carry ? bounded(v.validMonths, 1, 120) : 1,
      maxGenerations: v.carry ? bounded(v.generations, 0, 20) : 1,
    },
    manualSourceKind: v.source,
    electionGroup: v.group.trim(),
    applicabilityNote: v.note.trim(),
  };
}
