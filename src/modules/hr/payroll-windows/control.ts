import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollWindow,
  hrPayrollWindowMonth,
} from '@/config/db/hr-payroll-window-schema';
import type { PayrollWindowInput } from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  CHANGED,
  HrError,
  payrollGuard,
  period,
  setCondition,
  stable,
  type PayrollRow,
} from '../payroll-settlement/shared';
import { readBatch } from '../read-batch';
import { naturalMonths, windowSchema } from './validation';

export const WINDOW_OVERLAP =
  'Another regular payroll covers these actual dates. Resolve the existing payroll first.';
export const WINDOW_DEFINITION_CHANGED =
  'The saved payroll window definition cannot change. Void the draft before creating a different window.';
export type WindowRow = typeof hrPayrollWindow.$inferSelect;

export function definition(row: WindowRow): PayrollWindowInput {
  return {
    kind: 'regular',
    startOn: row.startOn,
    endOn: row.endOn,
    postingMonth: row.postingMonth,
    scheduledPayOn: row.scheduledPayOn,
    fixedAllowancePosting: 'month_end',
  };
}

export async function windowRow(ctx: HrContext, id: string) {
  const [row] = await db()
    .select()
    .from(hrPayrollWindow)
    .where(
      and(
        eq(hrPayrollWindow.companyId, ctx.companyId),
        eq(hrPayrollWindow.id, id)
      )
    );
  if (!row) throw new HrError('Payroll window not found.', 404);
  return row;
}

async function monthCoordination(
  ctx: HrContext,
  personId: string,
  months: string[]
) {
  const where = sql`${hrPayrollWindowMonth.companyId}=${ctx.companyId} and ${hrPayrollWindowMonth.personId}=${personId} and ${hrPayrollWindowMonth.naturalMonth} in(select value from json_each(${JSON.stringify(months)}))`;
  const rows: Array<typeof hrPayrollWindowMonth.$inferSelect> = await db()
    .select()
    .from(hrPayrollWindowMonth)
    .where(where)
    .orderBy(hrPayrollWindowMonth.naturalMonth);
  const missing = months.filter((m) => !rows.some((r) => r.naturalMonth === m));
  const now = Date.now();
  return {
    before: (q: ReturnType<typeof db>): AtomicStep[] => [
      payrollGuard(ctx, setCondition(hrPayrollWindowMonth, where, rows)),
      ...missing.map((m) =>
        q.insert(hrPayrollWindowMonth).values({
          id: getUuid(),
          companyId: ctx.companyId,
          personId,
          naturalMonth: m,
          version: 1,
          createdAt: now,
          updatedAt: now,
          createdBy: ctx.userId,
        })
      ),
    ],
    after: (q: ReturnType<typeof db>): AtomicStep[] => [
      q
        .update(hrPayrollWindowMonth)
        .set({
          version: sql`${hrPayrollWindowMonth.version}+1`,
          updatedAt: now,
        })
        .where(where),
    ],
  };
}

/** Existing monthly create/approve paths join the same cross-mode serialization point. */
export async function prepareLegacyWindowControl(
  ctx: HrContext,
  personId: string,
  month: string,
  allowRepair: boolean
) {
  const bounds = period(month, 'UTC');
  const clear = sql`not exists(select 1 from ${hrPayrollWindow} w join ${hrPayroll} p on p.id=w.current_payroll_id and p.company_id=w.company_id where w.company_id=${ctx.companyId} and w.person_id=${personId} and p.status<>'void' and w.start_on<=${bounds.endOn} and w.end_on>=${bounds.startOn})`;
  if (!allowRepair) {
    const [blocked] = await db()
      .select({ id: hrPayrollWindow.id })
      .from(hrPayrollWindow)
      .where(
        sql`${hrPayrollWindow.companyId}=${ctx.companyId} and not (${clear})`
      )
      .limit(1);
    if (blocked) throw new HrError(WINDOW_OVERLAP, 409);
  }
  const coord = await monthCoordination(ctx, personId, [month]);
  return {
    before: (q: ReturnType<typeof db>): AtomicStep[] => [
      ...coord.before(q),
      ...(!allowRepair ? [payrollGuard(ctx, clear, WINDOW_OVERLAP)] : []),
    ],
    after: coord.after,
  };
}

export async function prepareWindowControl(
  ctx: HrContext,
  personId: string,
  input: PayrollWindowInput,
  payroll?: PayrollRow,
  existing?: WindowRow
) {
  const data = windowSchema.parse(input),
    months = naturalMonths(data);
  const own =
    existing ??
    (payroll?.windowId ? await windowRow(ctx, payroll.windowId) : undefined);
  if (
    own &&
    (own.personId !== personId || stable(definition(own)) !== stable(data))
  )
    throw new HrError(WINDOW_DEFINITION_CHANGED, 409);
  if (
    payroll &&
    (!own || own.currentPayrollId !== payroll.id || payroll.windowId !== own.id)
  )
    throw new HrError(CHANGED, 409);
  const oldWhere = sql`${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.personId}=${personId} and ${hrPayroll.windowId} is null and ${hrPayroll.adjustmentCaseId} is null and ${hrPayroll.status}<>'void' and ${hrPayroll.period} in(select value from json_each(${JSON.stringify(months)}))`;
  const windowWhere = sql`${hrPayrollWindow.companyId}=${ctx.companyId} and ${hrPayrollWindow.personId}=${personId} and ${hrPayrollWindow.id}<>${own?.id ?? ''} and ${hrPayrollWindow.startOn}<=${data.endOn} and ${hrPayrollWindow.endOn}>=${data.startOn} and exists(select 1 from ${hrPayroll} p where p.id=${hrPayrollWindow.currentPayrollId} and p.company_id=${ctx.companyId} and p.status<>'void')`;
  const [old, overlapping] = await readBatch<[PayrollRow[], WindowRow[]]>([
    db().select().from(hrPayroll).where(oldWhere).limit(1),
    db().select().from(hrPayrollWindow).where(windowWhere).limit(1),
  ]);
  if (old.length || overlapping.length) throw new HrError(WINDOW_OVERLAP, 409);
  const coord = await monthCoordination(ctx, personId, months),
    id = own?.id ?? getUuid();
  return {
    id,
    own,
    data,
    months,
    before: (q: ReturnType<typeof db>): AtomicStep[] => [
      ...coord.before(q),
      payrollGuard(
        ctx,
        sql`not exists(select 1 from ${hrPayroll} where ${oldWhere}) and not exists(select 1 from ${hrPayrollWindow} where ${windowWhere})`,
        WINDOW_OVERLAP
      ),
      ...(own
        ? [
            payrollGuard(
              ctx,
              sql`exists(select 1 from ${hrPayrollWindow} where ${hrPayrollWindow.id}=${own.id} and ${hrPayrollWindow.companyId}=${ctx.companyId} and ${hrPayrollWindow.personId}=${personId} and ${hrPayrollWindow.version}=${own.version} and ${hrPayrollWindow.currentPayrollId} is ${own.currentPayrollId})`
            ),
          ]
        : []),
    ],
    create: (q: ReturnType<typeof db>, timezone: string): AtomicStep[] =>
      own
        ? []
        : [
            q.insert(hrPayrollWindow).values({
              id,
              companyId: ctx.companyId,
              personId,
              ...data,
              timezone,
              currentPayrollId: null,
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              createdBy: ctx.userId,
            }),
          ],
    after: (
      q: ReturnType<typeof db>,
      nextPayrollId: string | null
    ): AtomicStep[] => [
      q
        .update(hrPayrollWindow)
        .set({
          currentPayrollId: nextPayrollId,
          version: sql`${hrPayrollWindow.version}+1`,
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(hrPayrollWindow.id, id),
            eq(hrPayrollWindow.companyId, ctx.companyId)
          )
        ),
      ...coord.after(q),
    ],
  };
}

/** Payments and advance allocations operate on an existing obligation, not a new monthly reservation. */
export function windowFinancialGuard(ctx: HrContext, payroll: PayrollRow) {
  return payrollGuard(
    ctx,
    sql`exists(select 1 from ${hrPayrollWindow} where ${hrPayrollWindow.id}=${payroll.windowId ?? ''} and ${hrPayrollWindow.companyId}=${ctx.companyId} and ${hrPayrollWindow.personId}=${payroll.personId} and ${hrPayrollWindow.currentPayrollId}=${payroll.id}) and exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.version}=${payroll.version} and ${hrPayroll.windowId}=${payroll.windowId ?? ''})`
  );
}
