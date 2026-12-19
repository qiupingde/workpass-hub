import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
} from '@/config/db/hr-payroll-settlement-schema';
import {
  hrPayrollComponentAllocation,
  hrPayrollMonthComponent,
} from '@/config/db/hr-payroll-window-schema';
import type {
  PayrollWindowRounding,
  PayrollWindowsLine,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { HrError, stable, type PayrollRow } from '../payroll-settlement/shared';
import { readBatch } from '../read-batch';
import {
  allocatePayrollWindowComponent,
  PAYROLL_MONTH_COMPONENT_MAX_CENTS,
} from './rounding';

const exact = z
  .object({
    numerator: z.string().regex(/^(0|[1-9][0-9]{0,79})$/),
    denominator: z.string().regex(/^[1-9][0-9]{0,79}$/),
  })
  .strict();
const cumulative = z
  .object({
    exactMinorUnits: exact,
    roundedCents: z
      .number()
      .int()
      .min(0)
      .max(PAYROLL_MONTH_COMPONENT_MAX_CENTS),
  })
  .strict();
const schema = z
  .object({
    basis: z.literal('monthly_component_cumulative'),
    naturalMonth: z.string().regex(/^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$/),
    componentKey: z.string().min(1).max(200),
    rounding: z.enum(['half_up', 'down', 'up']),
    disclosure: z.literal('complete'),
    prior: cumulative,
    current: z
      .object({
        exactMinorUnits: exact,
        standaloneRoundedCents: z.number().int().min(0).max(100000000),
        allocatedCents: z.number().int().min(0).max(100000000),
        roundingAdjustmentCents: z
          .number()
          .int()
          .min(-100000000)
          .max(100000000),
      })
      .strict(),
    cumulative,
    allocationId: z.string().min(1).max(100).nullable(),
  })
  .strict();
export const invalidWindowRounding = () =>
  new HrError(
    'Monthly payroll allocation history is unavailable or invalid.',
    409
  );
/** Validate privileged persisted evidence before any employee redaction. */
export function validateFrozenWindowRounding(
  raw: unknown,
  line?: PayrollWindowsLine
): PayrollWindowRounding {
  try {
    const value = schema.parse(raw);
    const computed = allocatePayrollWindowComponent({
      priorExactMinorUnits: value.prior.exactMinorUnits,
      priorRoundedCents: value.prior.roundedCents,
      currentExactMinorUnits: value.current.exactMinorUnits,
      rounding: value.rounding,
    });
    if (
      stable(computed) !==
      stable({
        prior: value.prior,
        current: value.current,
        cumulative: value.cumulative,
      })
    )
      throw invalidWindowRounding();
    if (
      line &&
      (line.kind !== 'calculated' ||
        line.key !== value.componentKey ||
        line.rounding !== value.rounding ||
        line.amountCents !== value.current.allocatedCents ||
        stable(line.exactMinorUnits) !==
          stable(value.current.exactMinorUnits) ||
        !line.actualDates.length ||
        line.actualDates.some(
          (d) =>
            !z.iso.date().safeParse(d).success ||
            d.slice(0, 7) !== value.naturalMonth
        ))
    )
      throw invalidWindowRounding();
    return value;
  } catch {
    throw invalidWindowRounding();
  }
}
type Allocation = typeof hrPayrollComponentAllocation.$inferSelect;
export async function validateAllocationRows(
  ctx: HrContext,
  payroll: PayrollRow,
  rows: Allocation[]
) {
  if (!rows.length) return new Map<string, PayrollWindowRounding>();
  const [lines, heads, calculations] = await readBatch<
    [
      Array<typeof hrPayrollCalculationLine.$inferSelect>,
      Array<typeof hrPayrollMonthComponent.$inferSelect>,
      Array<{ id: string }>,
    ]
  >([
    db()
      .select()
      .from(hrPayrollCalculationLine)
      .where(
        and(
          eq(hrPayrollCalculationLine.companyId, ctx.companyId),
          sql`${hrPayrollCalculationLine.id} in(select value from json_each(${JSON.stringify(rows.map((r) => r.lineId))}))`
        )
      ),
    db()
      .select()
      .from(hrPayrollMonthComponent)
      .where(
        and(
          eq(hrPayrollMonthComponent.companyId, ctx.companyId),
          sql`${hrPayrollMonthComponent.id} in(select value from json_each(${JSON.stringify(rows.map((r) => r.componentId))}))`
        )
      ),
    db()
      .select({ id: hrPayrollCalculation.id })
      .from(hrPayrollCalculation)
      .where(
        and(
          eq(hrPayrollCalculation.companyId, ctx.companyId),
          eq(hrPayrollCalculation.payrollId, payroll.id),
          sql`${hrPayrollCalculation.id} in(select value from json_each(${JSON.stringify(rows.map((r) => r.calculationId))}))`
        )
      ),
  ]);
  const result = new Map<string, PayrollWindowRounding>();
  for (const row of rows) {
    try {
      const line = lines.find((l) => l.id === row.lineId),
        head = heads.find((h) => h.id === row.componentId);
      if (
        !line ||
        !head ||
        !calculations.some((c) => c.id === row.calculationId) ||
        row.companyId !== ctx.companyId ||
        row.personId !== payroll.personId ||
        row.payrollId !== payroll.id ||
        row.windowId !== payroll.windowId ||
        line.calculationId !== row.calculationId ||
        head.personId !== payroll.personId ||
        !['allocation', 'reversal'].includes(row.kind)
      )
        throw invalidWindowRounding();
      const frozenLine = JSON.parse(line.lineJson) as PayrollWindowsLine;
      const original = validateFrozenWindowRounding(
          frozenLine.windowRounding,
          frozenLine
        ),
        value = validateFrozenWindowRounding(
          JSON.parse(row.allocationJson),
          frozenLine
        );
      if (
        value.allocationId !==
          (row.kind === 'allocation' ? row.id : row.reversesId) ||
        value.componentKey !== head.economicKey ||
        value.naturalMonth !== head.naturalMonth ||
        value.rounding !== head.rounding ||
        row.amountCents !== value.current.allocatedCents ||
        line.amountCents !== row.amountCents ||
        line.componentKey !== value.componentKey ||
        stable({ ...original, allocationId: value.allocationId }) !==
          stable(value)
      )
        throw invalidWindowRounding();
      result.set(row.id, value);
    } catch {
      throw invalidWindowRounding();
    }
  }
  return result;
}

export async function requireWindowAllocationCoverage(
  ctx: HrContext,
  payroll: PayrollRow
) {
  if (!payroll.windowId || payroll.reviewedAt === null) return;
  const lineWhere = and(
    eq(hrPayrollCalculationLine.companyId, ctx.companyId),
    eq(
      hrPayrollCalculationLine.calculationId,
      payroll.currentCalculationId ?? ''
    )
  )!;
  const allocationWhere = and(
    eq(hrPayrollComponentAllocation.companyId, ctx.companyId),
    eq(hrPayrollComponentAllocation.payrollId, payroll.id),
    eq(
      hrPayrollComponentAllocation.calculationId,
      payroll.currentCalculationId ?? ''
    ),
    eq(hrPayrollComponentAllocation.kind, 'allocation')
  )!;
  const [checks] = await db()
    .select({
      valid: sql<number>`(select count(*) from ${hrPayrollCalculationLine} where ${lineWhere})>0 and (select count(*) from ${hrPayrollCalculationLine} where ${lineWhere})=(select count(*) from ${hrPayrollComponentAllocation} where ${allocationWhere}) and not exists(select ${hrPayrollCalculationLine.id} from ${hrPayrollCalculationLine} where ${lineWhere} except select ${hrPayrollComponentAllocation.lineId} from ${hrPayrollComponentAllocation} where ${allocationWhere})`,
    })
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.id, payroll.currentCalculationId ?? ''),
        eq(hrPayrollCalculation.companyId, ctx.companyId),
        eq(hrPayrollCalculation.payrollId, payroll.id)
      )
    );
  if (!checks?.valid) throw invalidWindowRounding();
}
