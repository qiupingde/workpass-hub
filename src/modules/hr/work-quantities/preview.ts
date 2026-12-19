import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkQuantityAdjustmentPolicy,
  WorkQuantityAllowancePolicy,
  WorkQuantityPolicyReference,
  WorkQuantityPreview,
} from '@/config/hr/work-quantities';

import { quantityClaims } from './claims';
import { calculateWorkQuantities } from './math';
import { effectivePolicies } from './math-shared';
import { calendarDates, current, hash, HrError, manager } from './shared';
import { loadQuantitySources } from './source-data';

export async function prepareQuantityPreview(ctx: HrContext, raw: unknown) {
  return buildQuantityPreview(ctx, await loadQuantitySources(ctx, raw));
}
/** Pure assembly of an already guarded source collection; shared with payroll's financial projection. */
export function buildQuantityPreview(
  ctx: HrContext,
  p: Awaited<ReturnType<typeof loadQuantitySources>>
) {
  const allowanceOnly = p.input.mode === 'allowance_only';
  const allowancePolicies =
    p.allowancePolicies as WorkQuantityAllowancePolicy[];
  const adjustmentPolicies = (
    allowanceOnly &&
    !allowancePolicies.some(
      (a) => a.definition.measurement === 'adjusted_eligible'
    )
      ? []
      : p.adjustmentPolicies
  ) as WorkQuantityAdjustmentPolicy[];
  const math = calculateWorkQuantities({
    sources: p.sources,
    adjustmentPolicies,
    allowancePolicies,
  });
  // Adjustment math may qualify adjusted-eligible allowances, but this intent
  // neither publishes adjustment authority nor claims those business days.
  if (allowanceOnly) math.adjustments = [];
  const dates = calendarDates(p.input.startOn, p.input.endOn),
    policySelection = dates.map((date) => ({
      date,
      adjustment: effectivePolicies(adjustmentPolicies, date)
        .map((p) => p.id)
        .sort(),
      allowance: effectivePolicies(allowancePolicies, date)
        .map((p) => p.id)
        .sort(),
    }));
  const selectedIds = new Set(
      policySelection.flatMap((d) => [...d.adjustment, ...d.allowance])
    ),
    references: WorkQuantityPolicyReference[] = [];
  for (const [kind, policies] of [
    ['adjustment', adjustmentPolicies],
    ['allowance', allowancePolicies],
  ] as const)
    for (const policy of policies)
      if (selectedIds.has(policy.id)) {
        const d = policy.definition;
        references.push({
          kind,
          id: policy.id,
          key: policy.key,
          revision: policy.revision,
          code: d.code,
          name: d.name,
          effectiveFrom: d.effectiveFrom,
          effectiveUntil: d.effectiveUntil,
          ...('basis' in d
            ? { basis: d.basis, steps: d.steps }
            : {
                allowance: {
                  measurement: d.measurement,
                  unit: d.unit,
                  occurrence: d.occurrence,
                  perSite: d.perSite,
                  minimumMinutes: d.minimumMinutes,
                  dayMode: d.dayMode,
                  dailyMinutes: d.dailyMinutes,
                  fixedPeriod: d.fixedPeriod,
                  proration: d.proration,
                  maximumQuantity: d.maximumQuantity,
                  stackingGroup: d.stackingGroup,
                  allowStacking: d.allowStacking,
                },
              }),
        });
      }
  const sourceFingerprint = hash({
    algorithm: 'c3b-1',
    companyId: ctx.companyId,
    personId: p.input.personId,
    period: p.sources.period,
    timezone: p.company.timezone,
    source: p.sourceState,
    policySelection,
    ...(allowanceOnly ? { mode: 'allowance_only' } : {}),
  });
  const configured = selectedIds.size > 0;
  if (
    configured &&
    !math.blockers.length &&
    !math.adjustments.length &&
    !math.allowances.length
  )
    math.blockers.push({
      code: 'quantity_no_eligible_sources',
      date: null,
      policyId: null,
    });
  const preview: WorkQuantityPreview = {
    ...math,
    ...(allowanceOnly ? { mode: 'allowance_only' as const } : {}),
    personId: p.person.id,
    personName: p.person.fullName,
    period: p.sources.period,
    timezone: p.company.timezone,
    status: !configured
      ? 'not_configured'
      : math.blockers.length
        ? 'blocked'
        : 'ready',
    sourceFingerprint,
    sourceReferences: [
      ...p.times.map((t) => ({
        type: 'timesheet' as const,
        id: t.id,
        date: t.date,
        version: t.version,
        canOpen: true,
      })),
      ...p.calcRows.map((c) => ({
        type: 'attendance_calculation' as const,
        id: c.id,
        date: c.businessDate,
        version: null,
        canOpen: true,
      })),
    ],
    policyReferences: references,
    sources: p.sources,
    sourceCurrent: true,
    canCreate: configured && !math.blockers.length,
    canonicalTimeChanged: false,
    payrollAdoption: 'not_implemented',
  };
  // The result already freezes public source facts. Keep private CAS evidence
  // once, and hash claims rather than repeating thousands of full claim objects
  // in the parent row (the actual claims are persisted on confirmation).
  const { sources: _duplicateSources, ...state } = p.sourceState;
  const claims = quantityClaims({ ...p, preview });
  const sourceJson = JSON.stringify({
    format: 'c3b-1',
    ...(allowanceOnly ? { mode: 'allowance_only' } : {}),
    state,
    claimFingerprint: hash(claims),
  });
  const scopeJson = JSON.stringify(p.fullScopes),
    bytes = (s: string) => Buffer.byteLength(s, 'utf8');
  const resultBytes = bytes(JSON.stringify(preview));
  if (
    preview.adjustments.length + preview.allowances.length > 2000 ||
    resultBytes > 1900000 ||
    bytes(sourceJson) > 1048576 ||
    bytes(scopeJson) > 1048576 ||
    bytes(JSON.stringify(claims)) > 1900000 ||
    resultBytes + bytes(sourceJson) + bytes(scopeJson) > 1900000
  ) {
    preview.blockers.push({
      code: 'quantity_output_limit_exceeded',
      date: null,
      policyId: null,
    });
    preview.status = 'blocked';
    preview.canCreate = false;
  }
  return { ...p, preview, sourceJson, scopeJson };
}
export async function quantityPreview(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const p = await prepareQuantityPreview(ctx, raw);
  await current(ctx);
  return p.preview;
}
