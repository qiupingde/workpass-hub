import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrAttendanceCalculation } from '@/config/db/hr-attendance-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import type { WorkQuantityPreview } from '@/config/hr/work-quantities';

import { savedCalculationDates } from '../attendance/calculation-history';
import {
  TIME_PAYROLL_FROZEN,
  timeAdoptionRangeCondition,
} from '../operations/time-adoption';
import { calendarDates, CHANGED, HrError, quantityGuard } from './shared';

export interface QuantityPayrollState {
  id?: string;
  startOn: string;
  endOn: string;
  preview: Pick<
    WorkQuantityPreview,
    'adjustments' | 'sources' | 'sourceReferences'
  >;
  scopes: Array<{ date: string }>;
}

/** Only approved active adoption freezes a statement; mere deferred selection is not adoption. */
export function quantityStatementUnadopted(
  ctx: HrContext,
  personId: string,
  ids: string[]
): SQL {
  const payload = JSON.stringify([...new Set(ids)]);
  return sql`not exists(select 1 from ${hrPayrollSourceClaim} c join ${hrPayroll} p on p.company_id=c.company_id and p.id=c.payroll_id where c.company_id=${ctx.companyId} and c.person_id=${personId} and p.person_id=${personId} and c.status='active' and p.status='approved' and ((c.source_kind='quantity_statement' and c.source_id in(select value from json_each(${payload}))) or (c.source_kind='timesheet' and json_extract(c.snapshot_json,'$.quantityStatementId') in(select value from json_each(${payload})))))`;
}

/** Read capabilities and writes share exactly the same predicates. The returned
 * guard is evaluated inside the caller's atomic transaction, including new claims. */
export async function prepareQuantityPayrollProtection(
  ctx: HrContext,
  personId: string,
  states: QuantityPayrollState[]
) {
  const checks: SQL[] = [
    quantityStatementUnadopted(
      ctx,
      personId,
      states.flatMap((s) => (s.id ? [s.id] : []))
    ),
  ];
  for (const state of states) {
    const months = [
      ...new Set(
        [
          ...calendarDates(state.startOn, state.endOn),
          ...state.scopes.map((s) => s.date),
        ].map((d) => d.slice(0, 7))
      ),
    ];
    // Old manual/source-month payroll retains its conservative full-month contract.
    checks.push(
      sql`not exists(select 1 from ${hrPayroll} p where p.company_id=${ctx.companyId} and p.person_id=${personId} and p.window_id is null and p.status='approved' and p.period in(select value from json_each(${JSON.stringify(months)})))`
    );
  }
  const adjustments = states.flatMap((s) => s.preview.adjustments);
  const ids = [...new Set(adjustments.map((a) => a.calculationId))];
  const calculations: Array<{ id: string; resultJson: string }> = ids.length
    ? await db()
        .select({
          id: hrAttendanceCalculation.id,
          resultJson: hrAttendanceCalculation.resultJson,
        })
        .from(hrAttendanceCalculation)
        .where(
          and(
            eq(hrAttendanceCalculation.companyId, ctx.companyId),
            eq(hrAttendanceCalculation.personId, personId),
            sql`${hrAttendanceCalculation.id} in(select value from json_each(${JSON.stringify(ids)}))`
          )
        )
    : [];
  const dates = new Set<string>();
  for (const state of states)
    for (const adjustment of state.preview.adjustments) {
      const rich = state.preview.sources.richDays.find(
        (r) => r.calculationId === adjustment.calculationId
      );
      const calc = calculations.find((c) => c.id === adjustment.calculationId);
      if (!rich || !calc || rich.businessDate !== adjustment.businessDate)
        throw new HrError(CHANGED, 409);
      dates.add(adjustment.businessDate);
      // Complete original/effective session dates plus the immutable calculation's
      // planned dependency span (including a next day with no actual work slice).
      for (const d of [
        ...rich.actualDates,
        ...savedCalculationDates(
          JSON.parse(calc.resultJson) as AttendanceCalculation
        ),
      ])
        dates.add(d);
      for (const r of state.preview.sourceReferences)
        if (r.type === 'timesheet' && adjustment.timesheetIds.includes(r.id))
          dates.add(r.date);
    }
  if (dates.size)
    checks.push(timeAdoptionRangeCondition(ctx, personId, [...dates].sort()));
  const condition = sql.join(
    checks.map((c) => sql`(${c})`),
    sql` and `
  );
  const [row] = await db()
    .select({ valid: sql<number>`case when ${condition} then 1 else 0 end` })
    .from(sql`(select 1)`);
  if (Number(row?.valid) !== 1) throw new HrError(TIME_PAYROLL_FROZEN, 409);
  return quantityGuard(ctx, condition, TIME_PAYROLL_FROZEN);
}
