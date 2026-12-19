import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollLineage } from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
} from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import { hrProjectSalaryAllocation } from '@/config/db/hr-project-cost-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError, permissionGuard } from '../core';
import { salarySummarySupport as support } from './salary-allocation';
import { prepareSalaryWindowSource } from './salary-window-source';
import {
  summaryPageGuard,
  summaryPageRange,
  summaryPageResult,
  summaryPageSchema,
} from './summary-page';

/** Partial fixed-salary amounts only; unsupported payroll and other wage components are explicit. */
export async function readProjectFixedSalarySummary(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string,
  reportGuards?: AtomicStep[],
  reportCoverage?: { grossCents?: number }
) {
  const fresh = await support.authorized(ctx);
  try {
    return await readFixedSummaryAuthorized(
      fresh,
      raw,
      sessionId,
      reportGuards,
      reportCoverage
    );
  } catch (error) {
    await atomic(() => [
      permissionGuard(fresh),
      support.sessionGuard(fresh, sessionId),
    ]);
    throw error;
  }
}

async function readFixedSummaryAuthorized(
  fresh: HrContext,
  raw: unknown,
  sessionId?: string,
  reportGuards?: AtomicStep[],
  reportCoverage?: { grossCents?: number }
) {
  const tooLarge = async (message: string): Promise<never> => {
    await atomic(() => [
      permissionGuard(fresh),
      support.sessionGuard(fresh, sessionId),
    ]);
    throw new HrError(message, 409);
  };
  const { period, includeWindows, page } = z
    .object({
      period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
      includeWindows: z.boolean().default(false),
      page: summaryPageSchema.optional(),
    })
    .strict()
    .parse(raw);
  const baseRange = and(
    eq(hrPayroll.companyId, fresh.companyId),
    eq(hrPayroll.period, period),
    eq(hrPayroll.status, 'approved')
  )!;
  const range = summaryPageRange(baseRange, page);
  const fetched = await db()
    .select({
      payroll: hrPayroll,
      window: hrPayrollWindow,
      hasLineage: sql<number>`exists(select 1 from ${hrPayrollLineage} l where l.company_id=${hrPayroll.companyId} and l.original_payroll_id=${hrPayroll.id})`,
    })
    .from(hrPayroll)
    .leftJoin(
      hrPayrollWindow,
      and(
        eq(hrPayrollWindow.id, hrPayroll.windowId),
        eq(hrPayrollWindow.companyId, hrPayroll.companyId)
      )
    )
    .where(range)
    .orderBy(hrPayroll.id)
    .limit(page ? page.limit + 1 : 201);
  const ids = fetched.map((row: any) => row.payroll.id as string);
  const pageInfo = page ? summaryPageResult(page, ids) : undefined;
  const payrolls = page ? fetched.slice(0, page.limit) : fetched;
  if (payrolls.length > 200)
    await tooLarge('Too many approved payrolls for this summary.');
  let outsideScopePayrollCount = 0,
    payrollsWithoutFixedLine = 0,
    includedPayrollCount = 0,
    fixedCents = 0,
    unallocatedCents = 0,
    fixedLineCount = 0,
    partCount = 0,
    grossCents = 0;
  const payrollProof: unknown[] = [],
    lineProof: unknown[] = [];
  const projects = new Map<
    string,
    {
      projectId: string;
      amountCents: number;
      labels: Array<{
        code: string;
        name: string;
        nameTranslations: Record<string, string>;
      }>;
    }
  >();
  for (const { payroll, window, hasLineage } of payrolls) {
    if (reportCoverage) {
      grossCents += payroll.grossCents;
      if (
        !Number.isSafeInteger(payroll.grossCents) ||
        payroll.grossCents < 0 ||
        !Number.isSafeInteger(grossCents)
      )
        throw new HrError('Approved payroll gross is inconsistent.', 409);
    }
    const eligibleWindow =
      includeWindows &&
      !!payroll.windowId &&
      !!window &&
      window.kind === 'regular' &&
      window.personId === payroll.personId &&
      window.currentPayrollId === payroll.id &&
      window.postingMonth === payroll.period &&
      !hasLineage;
    const supported =
      payroll.currency === 'SGD' &&
      payroll.mode === 'source' &&
      !!payroll.currentCalculationId &&
      (!payroll.windowId || eligibleWindow) &&
      !hasLineage &&
      !payroll.adjustmentCaseId &&
      !payroll.replacesPayrollId;
    let lineCount: number | null = null;
    if (!supported) outsideScopePayrollCount++;
    else {
      if (payroll.windowId) await prepareSalaryWindowSource(fresh, payroll);
      const lines = await db()
        .select({ id: hrPayrollCalculationLine.id })
        .from(hrPayrollCalculationLine)
        .where(
          and(
            eq(hrPayrollCalculationLine.companyId, fresh.companyId),
            eq(
              hrPayrollCalculationLine.calculationId,
              payroll.currentCalculationId!
            ),
            eq(hrPayrollCalculationLine.category, 'monthly_salary'),
            eq(hrPayrollCalculationLine.type, 'earning')
          )
        )
        .limit(21);
      if (lines.length > 20)
        await tooLarge('Too many fixed salary lines for this summary.');
      lineCount = lines.length;
      if (lines.length) includedPayrollCount++;
      else payrollsWithoutFixedLine++;
      for (const line of lines) {
        const source = await support.source(fresh, payroll.id, line.id);
        const row = await support.active(fresh, line.id);
        const saved = support.readSaved(row, source);
        fixedLineCount++;
        fixedCents += source.value.amountCents;
        unallocatedCents += saved.unallocatedCents;
        for (const part of saved.allocations) {
          if (++partCount > 10000)
            await tooLarge('Too many salary allocations for this summary.');
          const group = projects.get(part.projectId) ?? {
            projectId: part.projectId,
            amountCents: 0,
            labels: [],
          };
          const label = {
            code: part.project.code,
            name: part.project.name,
            nameTranslations: part.project.nameTranslations,
          };
          if (
            !group.labels.some(
              (x) => JSON.stringify(x) === JSON.stringify(label)
            )
          )
            group.labels.push(label);
          group.amountCents += part.amountCents;
          projects.set(part.projectId, group);
        }
        lineProof.push({
          payrollId: payroll.id,
          lineId: source.line.id,
          lineJson: source.line.lineJson,
          amount: source.line.amountCents,
          componentKey: source.line.componentKey,
          sourceKeys: source.line.sourceKeysJson,
          resultJson: source.calculation.resultJson,
          allocationId: row?.id ?? null,
          revision: row?.revision ?? null,
          sourceJson: row?.sourceJson ?? null,
          allocationsJson: row?.allocationsJson ?? null,
        });
      }
    }
    payrollProof.push({
      id: payroll.id,
      version: payroll.version,
      personId: payroll.personId,
      mode: payroll.mode,
      calculationId: payroll.currentCalculationId,
      currency: payroll.currency,
      windowId: payroll.windowId,
      adjustmentCaseId: payroll.adjustmentCaseId,
      replacesPayrollId: payroll.replacesPayrollId,
      gross: payroll.grossCents,
      deductions: payroll.otherDeductionsCents,
      allocated: payroll.allocatedCents,
      snapshot: payroll.snapshotJson,
      lineCount,
      windowCheck: includeWindows && !!payroll.windowId,
      window:
        includeWindows && payroll.windowId && window
          ? {
              id: window.id,
              version: window.version,
              personId: window.personId,
              kind: window.kind,
              currentPayrollId: window.currentPayrollId,
              startOn: window.startOn,
              endOn: window.endOn,
              postingMonth: window.postingMonth,
              scheduledPayOn: window.scheduledPayOn,
              fixedAllowancePosting: window.fixedAllowancePosting,
              timezone: window.timezone,
            }
          : null,
      hasLineage: Number(hasLineage),
    });
  }
  const pProof = JSON.stringify(payrollProof),
    lProof = JSON.stringify(lineProof);
  if (
    Buffer.byteLength(pProof, 'utf8') + Buffer.byteLength(lProof, 'utf8') >
    1_000_000
  )
    await tooLarge('Fixed salary summary is too large.');
  const selectedGuard = page
    ? summaryPageGuard(range, ids, page.limit)
    : sql`(select count(*) from ${hrPayroll} where ${range})=${payrolls.length}`;
  const unchanged = sql`${selectedGuard}
    and not exists(select 1 from json_each(${pProof}) j where not exists(select 1 from ${hrPayroll} p where p.company_id=${fresh.companyId} and p.period=${period} and p.status='approved'
      and p.id=json_extract(j.value,'$.id') and p.version=json_extract(j.value,'$.version') and p.person_id=json_extract(j.value,'$.personId')
      and p.mode=json_extract(j.value,'$.mode') and p.current_calculation_id is json_extract(j.value,'$.calculationId') and p.currency=json_extract(j.value,'$.currency')
      and p.window_id is json_extract(j.value,'$.windowId') and p.adjustment_case_id is json_extract(j.value,'$.adjustmentCaseId') and p.replaces_payroll_id is json_extract(j.value,'$.replacesPayrollId')
      and p.gross_cents=json_extract(j.value,'$.gross') and p.other_deductions_cents=json_extract(j.value,'$.deductions') and p.allocated_cents=json_extract(j.value,'$.allocated') and p.snapshot_json is json_extract(j.value,'$.snapshot')
      and (exists(select 1 from ${hrPayrollLineage} l where l.company_id=p.company_id and l.original_payroll_id=p.id))=json_extract(j.value,'$.hasLineage')
      and (json_extract(j.value,'$.windowCheck')=0 or (
        ((json_extract(j.value,'$.window.id') is null and not exists(select 1 from ${hrPayrollWindow} w where w.company_id=p.company_id and w.id=p.window_id))
         or exists(select 1 from ${hrPayrollWindow} w where w.company_id=p.company_id and w.id=p.window_id and w.id=json_extract(j.value,'$.window.id') and w.version=json_extract(j.value,'$.window.version') and w.person_id=json_extract(j.value,'$.window.personId') and w.kind=json_extract(j.value,'$.window.kind') and w.current_payroll_id is json_extract(j.value,'$.window.currentPayrollId') and w.start_on=json_extract(j.value,'$.window.startOn') and w.end_on=json_extract(j.value,'$.window.endOn') and w.posting_month=json_extract(j.value,'$.window.postingMonth') and w.scheduled_pay_on=json_extract(j.value,'$.window.scheduledPayOn') and w.fixed_allowance_posting=json_extract(j.value,'$.window.fixedAllowancePosting') and w.timezone=json_extract(j.value,'$.window.timezone')))
        ))
      and (json_extract(j.value,'$.lineCount') is null or (select count(*) from ${hrPayrollCalculationLine} l where l.company_id=p.company_id and l.calculation_id=p.current_calculation_id and l.category='monthly_salary' and l.type='earning')=json_extract(j.value,'$.lineCount'))))
    and not exists(select 1 from json_each(${lProof}) j where not exists(select 1 from ${hrPayroll} p join ${hrPayrollCalculation} c on c.id=p.current_calculation_id and c.company_id=p.company_id and c.payroll_id=p.id and c.person_id=p.person_id join ${hrPayrollCalculationLine} l on l.calculation_id=c.id and l.company_id=c.company_id
      where p.company_id=${fresh.companyId} and p.id=json_extract(j.value,'$.payrollId') and c.result_json=json_extract(j.value,'$.resultJson') and l.id=json_extract(j.value,'$.lineId')
      and l.line_json=json_extract(j.value,'$.lineJson') and l.component_key=json_extract(j.value,'$.componentKey') and l.source_keys_json=json_extract(j.value,'$.sourceKeys') and l.amount_cents=json_extract(j.value,'$.amount') and l.category='monthly_salary' and l.type='earning'
      and ((json_extract(j.value,'$.allocationId') is null and not exists(select 1 from ${hrProjectSalaryAllocation} a where a.company_id=p.company_id and a.line_id=l.id and a.status='active'))
        or exists(select 1 from ${hrProjectSalaryAllocation} a where a.company_id=p.company_id and a.line_id=l.id and a.status='active' and a.id=json_extract(j.value,'$.allocationId') and a.revision=json_extract(j.value,'$.revision') and a.source_json=json_extract(j.value,'$.sourceJson') and a.allocations_json=json_extract(j.value,'$.allocationsJson')))))`;
  const summaryGuards: AtomicStep[] = [
    permissionGuard(fresh),
    support.sessionGuard(fresh, sessionId),
    support.stateGuard(fresh, unchanged),
  ];
  await atomic(() => summaryGuards);
  // A combined report must replay these guards with its other sources in a
  // single atomic batch before returning amounts from multiple summaries.
  reportGuards?.push(...summaryGuards);
  if (reportCoverage) reportCoverage.grossCents = grossCents;
  const assignedCents = [...projects.values()].reduce(
    (sum, item) => sum + item.amountCents,
    0
  );
  if (
    !Number.isSafeInteger(fixedCents) ||
    assignedCents + unallocatedCents !== fixedCents
  )
    throw new HrError('Fixed salary summary is inconsistent.', 409);
  return {
    period,
    currency: 'SGD',
    approvedPayrollCount: payrolls.length,
    includedPayrollCount,
    outsideScopePayrollCount,
    payrollsWithoutFixedLine,
    fixedLineCount,
    fixedCents,
    assignedCents,
    unallocatedCents,
    projects: [...projects.values()].sort((a, b) =>
      a.projectId.localeCompare(b.projectId)
    ),
    ...(pageInfo ? { page: pageInfo } : {}),
    partial: true as const,
    ...(includeWindows
      ? { representation: 'regular_windows_v1' as const }
      : {}),
  };
}
