import { isDeepStrictEqual } from 'node:util';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrPayroll, hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrPayrollLineage } from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
  hrPayrollSourceClaim,
} from '@/config/db/hr-payroll-settlement-schema';
import {
  hrPayrollComponentAllocation,
  hrPayrollMonthComponent,
} from '@/config/db/hr-payroll-window-schema';
import { hrProjectTimeAllocation } from '@/config/db/hr-project-cost-schema';
import type { HrContext } from '@/config/hr/types';

import {
  assertCurrentContext,
  assertPermission,
  HrError,
  permissionGuard,
} from '../core';
import { timesheetScope } from '../core/lists';
import { requirePayrollRead } from '../payroll-settlement/access';
import { validateAllocationRows } from '../payroll-windows/frozen-rounding';
import { validateCanonicalNormalLine } from './canonical-normal-line';
import {
  assessCanonicalTimeEvidence,
  canonicalTimeBreakdownSources,
} from './canonical-time-evidence';
import { projectWageHierarchy } from './hierarchical-wage';
import { allocateNormalProjectWage } from './normal-project-wage';
import { salarySummarySupport } from './salary-allocation';
import { prepareSalaryWindowSource } from './salary-window-source';

/** Reconcile current evidence; the opt-in wage result is a snapshot, not a locked cost. */
export async function readCanonicalTimeReadiness(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string,
  internalWagePolicy?: 'first' | 'last',
  includeWindows = false,
  basis: 'normal' | 'overtime' = 'normal',
  includeHierarchy = false,
  reportGuards?: AtomicStep[],
  reportHint?: { noOvertime?: boolean }
) {
  if (basis !== 'normal' && basis !== 'overtime')
    throw new HrError('Unsupported time basis.', 400);
  if (basis === 'overtime' && !internalWagePolicy)
    throw new HrError('Wage representation is required.', 400);
  if (includeHierarchy && !internalWagePolicy)
    throw new HrError('Wage representation is required.', 400);
  const lineCategory = basis === 'normal' ? 'normal_time' : 'premium_time';
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'finance.read');
  assertPermission(fresh, 'time.read');
  assertPermission(fresh, 'organization.manage');
  const rejectCapacity = async (message: string): Promise<never> => {
    await atomic(() => [
      permissionGuard(fresh),
      salarySummarySupport.sessionGuard(fresh, sessionId),
    ]);
    throw new HrError(message, 409);
  };
  const { payrollId } = z
    .object({ payrollId: z.string().trim().min(1).max(100) })
    .strict()
    .parse(raw);
  const { payroll } = await requirePayrollRead(fresh, payrollId, 'management');
  if (
    payroll.status !== 'approved' ||
    payroll.mode !== 'source' ||
    !payroll.currentCalculationId ||
    (payroll.windowId && (!internalWagePolicy || !includeWindows)) ||
    payroll.adjustmentCaseId ||
    payroll.replacesPayrollId
  )
    throw new HrError(
      'Only approved standalone source payroll is supported.',
      409
    );
  const windowSource = payroll.windowId
    ? await prepareSalaryWindowSource(fresh, payroll)
    : undefined;
  const [calculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.companyId, fresh.companyId),
        eq(hrPayrollCalculation.payrollId, payroll.id),
        eq(hrPayrollCalculation.personId, payroll.personId),
        eq(hrPayrollCalculation.id, payroll.currentCalculationId)
      )
    )
    .limit(1);
  if (!calculation)
    throw new HrError('Frozen payroll source is unavailable.', 409);
  let source: any, result: any, input: any;
  try {
    source = JSON.parse(calculation.sourceJson);
    result = JSON.parse(calculation.resultJson);
    input = windowSource ? JSON.parse(calculation.inputJson) : null;
  } catch {
    throw new HrError('Frozen payroll source is unavailable.', 409);
  }
  if (
    !source ||
    !Array.isArray(source.claims) ||
    !source.lineSources ||
    !result ||
    !Array.isArray(result.lines) ||
    result.totals?.currency !== payroll.currency ||
    result.totals?.grossCents !== payroll.grossCents ||
    result.totals?.otherDeductionsCents !== payroll.otherDeductionsCents ||
    result.totals?.allocatedCents !== payroll.allocatedCents ||
    result.totals?.netCents !==
      payroll.grossCents - payroll.otherDeductionsCents - payroll.allocatedCents
  )
    throw new HrError('Frozen payroll source is inconsistent.', 409);
  if (
    windowSource &&
    (input?.personId !== payroll.personId ||
      input?.window?.kind !== 'regular' ||
      input.window.startOn !== windowSource.window.startOn ||
      input.window.endOn !== windowSource.window.endOn ||
      input.window.postingMonth !== windowSource.window.postingMonth ||
      input.window.scheduledPayOn !== windowSource.window.scheduledPayOn ||
      input.window.fixedAllowancePosting !==
        windowSource.window.fixedAllowancePosting)
  )
    throw new HrError('Frozen payroll window is inconsistent.', 409);
  const lineWhere = and(
    eq(hrPayrollCalculationLine.companyId, fresh.companyId),
    eq(hrPayrollCalculationLine.calculationId, calculation.id),
    eq(hrPayrollCalculationLine.category, lineCategory),
    eq(hrPayrollCalculationLine.type, 'earning')
  )!;
  const lines = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(lineWhere)
    .limit(21);
  if (lines.length > 20) await rejectCapacity('Too many normal-time lines.');
  const expectedLines = result.lines.filter(
    (v: any) => v?.category === lineCategory && v?.type === 'earning'
  );
  if (
    expectedLines.length !== lines.length ||
    new Set(expectedLines.map((v: any) => v.key)).size !== expectedLines.length
  )
    throw new HrError('Frozen payroll line set is inconsistent.', 409);
  const prepared = lines.map((row: any) => {
    let line: any, keys: string[];
    try {
      line = JSON.parse(row.lineJson);
      keys = z
        .array(z.string().min(1).max(300))
        .min(1)
        .max(200)
        .parse(JSON.parse(row.sourceKeysJson));
    } catch {
      throw new HrError('Frozen payroll line is unavailable.', 409);
    }
    const matches = result.lines.filter(
      (v: any) => v?.key === row.componentKey
    );
    if (
      matches.length !== 1 ||
      !isDeepStrictEqual(matches[0], line) ||
      !isDeepStrictEqual(source.lineSources[row.componentKey], keys) ||
      line.key !== row.componentKey ||
      line.category !== row.category ||
      line.type !== row.type ||
      line.amountCents !== row.amountCents
    )
      throw new HrError('Frozen payroll line is inconsistent.', 409);
    return { row, line, keys };
  });
  const keys = prepared.flatMap((v: any) => v.keys);
  if (keys.length > 200) await rejectCapacity('Too many normal-time sources.');
  if (
    new Set(keys).size !== keys.length ||
    keys.some((v: string) => !v.startsWith('time:') || v.length <= 5)
  )
    throw new HrError('Frozen time sources are unavailable.', 409);
  const ids = keys.map((v: string) => v.slice(5));
  const keyJson = JSON.stringify(keys),
    idJson = JSON.stringify(ids);
  const claimWhere = and(
    eq(hrPayrollSourceClaim.companyId, fresh.companyId),
    eq(hrPayrollSourceClaim.payrollId, payroll.id),
    eq(hrPayrollSourceClaim.calculationId, calculation.id),
    eq(hrPayrollSourceClaim.personId, payroll.personId),
    eq(hrPayrollSourceClaim.status, 'active'),
    sql`${hrPayrollSourceClaim.componentKey} in (select value from json_each(${keyJson}))`
  )!;
  const claims = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(claimWhere);
  if (claims.length !== keys.length)
    throw new HrError('Frozen time claims are unavailable.', 409);
  for (const key of keys) {
    const stored = claims.filter((v: any) => v.componentKey === key),
      frozen = source.claims.filter((v: any) => v?.componentKey === key);
    if (stored.length !== 1 || frozen.length !== 1)
      throw new HrError('Frozen time claims are inconsistent.', 409);
    const a = stored[0],
      b = frozen[0];
    let snapshot: unknown;
    try {
      snapshot = JSON.parse(a.snapshotJson);
    } catch {
      throw new HrError('Frozen time claims are unavailable.', 409);
    }
    if (
      !isDeepStrictEqual(snapshot, b.snapshot) ||
      [
        'componentKey',
        'sourceKind',
        'sourceId',
        'sourceVersion',
        'actualDate',
        'groupKey',
        'wholeAllocationFingerprint',
      ].some((field) => a[field] !== b[field])
    )
      throw new HrError('Frozen time claims are inconsistent.', 409);
    if (
      b.groupKey === null &&
      b.wholeAllocationFingerprint === null &&
      (typeof b.actualDate !== 'string' ||
        (windowSource
          ? b.actualDate < windowSource.window.startOn ||
            b.actualDate > windowSource.window.endOn
          : !/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(payroll.period) ||
            !b.actualDate.startsWith(payroll.period + '-')))
    )
      throw new HrError(
        'Frozen canonical time is outside the payroll period.',
        409
      );
  }
  const lineIds = JSON.stringify(lines.map((line: any) => line.id));
  const roundingWhere = and(
    eq(hrPayrollComponentAllocation.companyId, fresh.companyId),
    eq(hrPayrollComponentAllocation.payrollId, payroll.id),
    eq(hrPayrollComponentAllocation.calculationId, calculation.id),
    eq(hrPayrollComponentAllocation.kind, 'allocation'),
    sql`${hrPayrollComponentAllocation.lineId} in (select value from json_each(${lineIds}))`
  )!;
  let roundingProof = '[]';
  if (windowSource) {
    const roundingRows = await db()
      .select()
      .from(hrPayrollComponentAllocation)
      .where(roundingWhere);
    if (
      roundingRows.length !== lines.length ||
      new Set(roundingRows.map((row: any) => row.lineId)).size !== lines.length
    )
      throw new HrError('Window rounding evidence is unavailable.', 409);
    const checked = await validateAllocationRows(fresh, payroll, roundingRows);
    const heads = await db()
      .select()
      .from(hrPayrollMonthComponent)
      .where(
        and(
          eq(hrPayrollMonthComponent.companyId, fresh.companyId),
          sql`${hrPayrollMonthComponent.id} in (select value from json_each(${JSON.stringify(roundingRows.map((r: any) => r.componentId))}))`
        )
      );
    if (
      heads.length !== roundingRows.length ||
      checked.size !== roundingRows.length
    )
      throw new HrError('Window rounding evidence is unavailable.', 409);
    roundingProof = JSON.stringify(
      roundingRows.map((r: any) => {
        const head = heads.find((h: any) => h.id === r.componentId);
        const line = prepared.find((v: any) => v.row.id === r.lineId);
        const rounding = checked.get(r.id);
        if (
          !head ||
          !line ||
          !rounding ||
          head.currency !== payroll.currency ||
          head.personId !== payroll.personId ||
          head.economicKey !== rounding.componentKey ||
          head.naturalMonth !== rounding.naturalMonth ||
          head.rounding !== rounding.rounding
        )
          throw new HrError('Window rounding evidence is inconsistent.', 409);
        const dates = [
          ...new Set(
            line.keys.map(
              (key: string) =>
                claims.find((c: any) => c.componentKey === key)!.actualDate
            )
          ),
        ].sort();
        if (
          !Array.isArray(line.line.actualDates) ||
          !isDeepStrictEqual([...line.line.actualDates].sort(), dates)
        )
          throw new HrError('Window payroll dates are inconsistent.', 409);
        return {
          id: r.id,
          componentId: r.componentId,
          lineId: r.lineId,
          personId: r.personId,
          windowId: r.windowId,
          amount: r.amountCents,
          allocation: r.allocationJson,
          headVersion: r.headVersion,
          head: {
            personId: head.personId,
            currency: head.currency,
            naturalMonth: head.naturalMonth,
            economicKey: head.economicKey,
            rounding: head.rounding,
          },
        };
      })
    );
  }
  const timeWhere = and(
    eq(hrTimesheet.companyId, fresh.companyId),
    eq(hrTimesheet.personId, payroll.personId),
    sql`${hrTimesheet.id} in (select value from json_each(${idJson}))`,
    timesheetScope(fresh)
  )!;
  const times = await db().select().from(hrTimesheet).where(timeWhere);
  const timeIds = JSON.stringify(times.map((v: any) => v.id));
  const allocationWhere = and(
    eq(hrProjectTimeAllocation.companyId, fresh.companyId),
    eq(hrProjectTimeAllocation.status, 'active'),
    sql`${hrProjectTimeAllocation.timesheetId} in (select value from json_each(${timeIds}))`
  )!;
  const allocations = await db()
    .select()
    .from(hrProjectTimeAllocation)
    .where(allocationWhere);
  const inputTimes = times.map((v: any) => ({
    id: v.id,
    companyId: v.companyId,
    personId: v.personId,
    version: v.version,
    status: v.status,
    siteId: v.siteId,
    date: v.date,
    startTime: v.startTime,
    endTime: v.endTime,
    breakMinutes: v.breakMinutes,
    source: v.source,
    normalMinutes: v.normalMinutes,
    overtimeMinutes: v.otMinutes,
  }));
  let output: Array<{
    lineKey: string;
    verification: ReturnType<typeof validateCanonicalNormalLine>;
    evidence: ReturnType<typeof assessCanonicalTimeEvidence>;
    sourceDates: string[];
    wage?: ReturnType<typeof allocateNormalProjectWage>;
    windowRounding?: { standaloneCents: number; adjustmentCents: number };
    hierarchy?: ReturnType<typeof projectWageHierarchy> | null;
  }>;
  try {
    output = prepared.map((v: any) => {
      if (internalWagePolicy && v.line?.rate?.currency !== payroll.currency)
        throw Error('cost_payroll_currency_mismatch');
      const evidence = assessCanonicalTimeEvidence(
        {
          companyId: fresh.companyId,
          personId: payroll.personId,
          sourceKeys: v.keys,
          claims: source.claims,
          timesheets: inputTimes,
          allocations,
        },
        basis
      );
      const verification = validateCanonicalNormalLine({
        line: v.line,
        sourceKeys: v.keys,
        evidence,
        isWindow: !!windowSource,
        basis,
      });
      const sourceDates: string[] = v.keys.map(
        (key: string) =>
          claims.find((c: any) => c.componentKey === key)!.actualDate
      );
      const wage = internalWagePolicy
        ? allocateNormalProjectWage({
            line: v.line,
            sourceKeys: v.keys,
            evidence,
            unallocatedTie: internalWagePolicy,
            isWindow: !!windowSource,
            basis,
          })
        : undefined;
      const hierarchy =
        includeHierarchy && wage?.available
          ? projectWageHierarchy(
              wage,
              canonicalTimeBreakdownSources({
                evidence,
                allocations,
                dates: Object.fromEntries(
                  v.keys.map((key: string, i: number) => [key, sourceDates[i]])
                ),
                basis,
              })
            )
          : null;
      return {
        lineKey: v.row.componentKey,
        verification,
        evidence,
        sourceDates,
        ...(windowSource
          ? {
              windowRounding: {
                standaloneCents:
                  v.line.windowRounding.current.standaloneRoundedCents,
                adjustmentCents:
                  v.line.windowRounding.current.roundingAdjustmentCents,
              },
            }
          : {}),
        ...(internalWagePolicy ? { wage } : {}),
        ...(includeHierarchy ? { hierarchy } : {}),
      };
    });
  } catch {
    throw new HrError('Time readiness evidence is inconsistent.', 409);
  }
  const lineProof = JSON.stringify(
    lines.map((v: any) => ({
      id: v.id,
      key: v.componentKey,
      json: v.lineJson,
      sourceKeys: v.sourceKeysJson,
      amount: v.amountCents,
    }))
  );
  const claimProof = JSON.stringify(
    claims.map((v: any) => ({
      id: v.id,
      key: v.componentKey,
      sourceKind: v.sourceKind,
      sourceId: v.sourceId,
      sourceVersion: v.sourceVersion,
      actualDate: v.actualDate,
      groupKey: v.groupKey,
      fingerprint: v.wholeAllocationFingerprint,
      snapshot: v.snapshotJson,
    }))
  );
  const timeProof = JSON.stringify(inputTimes),
    allocationProof = JSON.stringify(
      allocations.map((v: any) => ({
        id: v.id,
        timeId: v.timesheetId,
        timeVersion: v.timesheetVersion,
        revision: v.revision,
        source: v.sourceJson,
        parts: v.allocationsJson,
      }))
    );
  if (
    Buffer.byteLength(calculation.sourceJson, 'utf8') +
      Buffer.byteLength(calculation.resultJson, 'utf8') +
      Buffer.byteLength(
        lineProof +
          claimProof +
          timeProof +
          allocationProof +
          roundingProof +
          (windowSource ? calculation.inputJson : ''),
        'utf8'
      ) >
    1_000_000
  )
    await rejectCapacity('Time readiness evidence is too large.');
  if (
    includeHierarchy &&
    Buffer.byteLength(JSON.stringify(output), 'utf8') > 1_000_000
  )
    await rejectCapacity('Wage hierarchy is too large.');
  const guard = sql`exists(select 1 from ${hrPayroll} p join ${hrPayrollCalculation} c on c.id=p.current_calculation_id and c.company_id=p.company_id and c.payroll_id=p.id and c.person_id=p.person_id where p.id=${payroll.id} and p.company_id=${fresh.companyId} and p.person_id=${payroll.personId} and p.period=${payroll.period} and p.version=${payroll.version} and p.status='approved' and p.mode='source' and p.current_calculation_id=${calculation.id} and p.window_id is ${payroll.windowId} and p.adjustment_case_id is null and p.replaces_payroll_id is null and p.currency=${payroll.currency} and p.gross_cents=${payroll.grossCents} and p.other_deductions_cents=${payroll.otherDeductionsCents} and p.allocated_cents=${payroll.allocatedCents} and p.snapshot_json is ${payroll.snapshotJson} and c.source_json=${calculation.sourceJson} and c.result_json=${calculation.resultJson})
    and (select count(*) from ${hrPayrollCalculationLine} where ${lineWhere})=${lines.length}
    and not exists(select 1 from json_each(${lineProof}) j where not exists(select 1 from ${hrPayrollCalculationLine} l where l.company_id=${fresh.companyId} and l.calculation_id=${calculation.id} and l.id=json_extract(j.value,'$.id') and l.component_key=json_extract(j.value,'$.key') and l.line_json=json_extract(j.value,'$.json') and l.source_keys_json=json_extract(j.value,'$.sourceKeys') and l.amount_cents=json_extract(j.value,'$.amount') and l.category=${lineCategory} and l.type='earning'))
    and (select count(*) from ${hrPayrollSourceClaim} where ${claimWhere})=${claims.length}
    and not exists(select 1 from json_each(${claimProof}) j where not exists(select 1 from ${hrPayrollSourceClaim} c where c.company_id=${fresh.companyId} and c.payroll_id=${payroll.id} and c.calculation_id=${calculation.id} and c.person_id=${payroll.personId} and c.status='active' and c.id=json_extract(j.value,'$.id') and c.component_key=json_extract(j.value,'$.key') and c.source_kind=json_extract(j.value,'$.sourceKind') and c.source_id=json_extract(j.value,'$.sourceId') and c.source_version is json_extract(j.value,'$.sourceVersion') and c.actual_date=json_extract(j.value,'$.actualDate') and c.group_key is json_extract(j.value,'$.groupKey') and c.whole_allocation_fingerprint is json_extract(j.value,'$.fingerprint') and c.snapshot_json=json_extract(j.value,'$.snapshot')))
    and (select count(*) from ${hrTimesheet} where ${timeWhere})=${times.length}
    and not exists(select 1 from json_each(${timeProof}) j where not exists(select 1 from ${hrTimesheet} where ${timeWhere} and ${hrTimesheet.id}=json_extract(j.value,'$.id') and ${hrTimesheet.version}=json_extract(j.value,'$.version') and ${hrTimesheet.status}=json_extract(j.value,'$.status') and ${hrTimesheet.siteId}=json_extract(j.value,'$.siteId') and ${hrTimesheet.date}=json_extract(j.value,'$.date') and ${hrTimesheet.startTime} is json_extract(j.value,'$.startTime') and ${hrTimesheet.endTime} is json_extract(j.value,'$.endTime') and ${hrTimesheet.breakMinutes}=json_extract(j.value,'$.breakMinutes') and ${hrTimesheet.source}=json_extract(j.value,'$.source') and ${hrTimesheet.normalMinutes}=json_extract(j.value,'$.normalMinutes') and ${hrTimesheet.otMinutes}=json_extract(j.value,'$.overtimeMinutes')))
    and (select count(*) from ${hrProjectTimeAllocation} where ${allocationWhere})=${allocations.length}
    and not exists(select 1 from json_each(${allocationProof}) j where not exists(select 1 from ${hrProjectTimeAllocation} where ${allocationWhere} and ${hrProjectTimeAllocation.id}=json_extract(j.value,'$.id') and ${hrProjectTimeAllocation.timesheetId}=json_extract(j.value,'$.timeId') and ${hrProjectTimeAllocation.timesheetVersion}=json_extract(j.value,'$.timeVersion') and ${hrProjectTimeAllocation.revision}=json_extract(j.value,'$.revision') and ${hrProjectTimeAllocation.sourceJson}=json_extract(j.value,'$.source') and ${hrProjectTimeAllocation.allocationsJson}=json_extract(j.value,'$.parts')))`;
  const correctionGuard = internalWagePolicy
    ? sql`not exists(select 1 from ${hrPayrollLineage} l where l.company_id=${fresh.companyId} and l.original_payroll_id=${payroll.id})`
    : sql`1=1`;
  const roundingGuard = sql`(select count(*) from ${hrPayrollComponentAllocation} where ${roundingWhere})=${lines.length}
    and exists(select 1 from ${hrPayrollCalculation} c where c.company_id=${fresh.companyId} and c.id=${calculation.id} and c.input_json=${calculation.inputJson})
    and not exists(select 1 from json_each(${roundingProof}) j where not exists(select 1 from ${hrPayrollComponentAllocation} a join ${hrPayrollMonthComponent} h on h.id=a.component_id and h.company_id=a.company_id
      where a.company_id=${fresh.companyId} and a.payroll_id=${payroll.id} and a.calculation_id=${calculation.id} and a.kind='allocation'
      and (a.id=json_extract(j.value,'$.id') and a.component_id=json_extract(j.value,'$.componentId') and a.line_id=json_extract(j.value,'$.lineId') and a.person_id=json_extract(j.value,'$.personId') and a.window_id=json_extract(j.value,'$.windowId'))
      and (a.amount_cents=json_extract(j.value,'$.amount') and a.allocation_json=json_extract(j.value,'$.allocation') and a.head_version=json_extract(j.value,'$.headVersion'))
      and (h.person_id=json_extract(j.value,'$.head.personId') and h.currency=json_extract(j.value,'$.head.currency') and h.natural_month=json_extract(j.value,'$.head.naturalMonth') and h.economic_key=json_extract(j.value,'$.head.economicKey') and h.rounding=json_extract(j.value,'$.head.rounding'))
      and not exists(select 1 from ${hrPayrollComponentAllocation} r where r.company_id=a.company_id and r.kind='reversal' and r.reverses_id=a.id)))`;
  // A report may omit the second read only if the frozen result has no
  // overtime earning and the final shared guard also proves no matching row.
  // The existing source guard pins result_json to the parsed snapshot.
  const noOvertime =
    !!reportHint &&
    !!reportGuards &&
    !!internalWagePolicy &&
    basis === 'normal' &&
    !result.lines.some(
      (v: any) => v?.category === 'premium_time' && v?.type === 'earning'
    );
  const absentOvertimeGuard = sql`not exists(select 1 from ${hrPayrollCalculationLine} l where l.company_id=${fresh.companyId} and l.calculation_id=${calculation.id} and l.category='premium_time' and l.type='earning')`;
  const sourceGuards: AtomicStep[] = [
    permissionGuard(fresh),
    salarySummarySupport.sessionGuard(fresh, sessionId),
    salarySummarySupport.stateGuard(fresh, guard),
    ...(internalWagePolicy
      ? [salarySummarySupport.stateGuard(fresh, correctionGuard)]
      : []),
    ...(windowSource
      ? [
          salarySummarySupport.stateGuard(fresh, windowSource.guard),
          salarySummarySupport.stateGuard(fresh, roundingGuard),
        ]
      : []),
    ...(noOvertime
      ? [salarySummarySupport.stateGuard(fresh, absentOvertimeGuard)]
      : []),
  ];
  await atomic(() => sourceGuards);
  // Internal multi-payroll callers must run every captured guard together
  // with a guard for the payroll set before exposing a combined result.
  // A completed per-payroll check alone cannot establish a report snapshot.
  reportGuards?.push(...sourceGuards);
  if (noOvertime && reportHint) reportHint.noOvertime = true;
  return {
    payrollId,
    period: payroll.period,
    lines: output,
    ...(internalWagePolicy
      ? {
          representation:
            basis === 'overtime'
              ? windowSource
                ? ('overtime_wage_windows_v1' as const)
                : ('overtime_wage_v1' as const)
              : windowSource
                ? ('normal_wage_windows_v2' as const)
                : ('normal_wage_v1' as const),
          currency: payroll.currency,
          ...(includeHierarchy
            ? { detailVersion: 'hierarchy_v1' as const }
            : {}),
        }
      : {}),
  };
}
