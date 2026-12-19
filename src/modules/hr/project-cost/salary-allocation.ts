import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { noticeSessionGuard } from '@/server/hr/notice-session';
import { and, eq, gt, inArray, sql, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrAuditLog,
  hrCompany,
  hrEmployeeLogin,
  hrPerson,
} from '@/config/db/hr-core-schema';
import {
  hrOperationReceipt,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollLineage,
} from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
} from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import {
  hrProjectCostProject,
  hrProjectSalaryAllocation,
} from '@/config/db/hr-project-cost-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import {
  readTeamTranslations,
  teamTranslationsSchema,
} from '@/lib/hr-team-translations';

import {
  assertPermission,
  auditLogValues,
  getContext,
  HrError,
  permissionGuard,
} from '../core';
import { requirePayrollRead } from '../payroll-settlement/access';
import { payrollSnapshot } from '../payroll-settlement/read-model';
import { payrollRow } from '../payroll-settlement/shared';
import { prepareSalaryWindowSource } from './salary-window-source';

const id = z.string().trim().min(1).max(100);
const parts = z
  .array(
    z
      .object({
        projectId: id,
        amountCents: z.number().int().positive().max(100_000_000),
      })
      .strict()
  )
  .max(50)
  .refine((rows) => new Set(rows.map((x) => x.projectId)).size === rows.length);
const savedPart = z
  .object({
    projectId: id,
    amountCents: z.number().int().positive().max(100_000_000),
    project: z
      .object({
        id,
        version: z.number().int().positive(),
        code: z.string(),
        name: z.string(),
        nameTranslations: teamTranslationsSchema,
      })
      .strict(),
  })
  .strict()
  .refine((v) => v.project.id === v.projectId);
const savedParts = z
  .array(savedPart)
  .max(50)
  .refine((rows) => new Set(rows.map((x) => x.projectId)).size === rows.length);
const request = z
  .object({
    payrollId: id,
    lineId: id,
    expectedPayrollVersion: z.number().int().positive(),
    expectedRevision: z.number().int().nonnegative(),
    allocations: parts,
    idempotencyKey: z.string().min(8).max(120),
    recoveryVersion: z.literal(2).optional(),
  })
  .strict();
const lineSchema = z
  .object({
    kind: z.literal('calculated'),
    key: z.string(),
    type: z.literal('earning'),
    category: z.literal('monthly_salary'),
    amountCents: z.number().int().nonnegative().max(100_000_000),
    rate: z.object({ currency: z.string() }).passthrough(),
  })
  .passthrough();
const changed = 'Salary allocation or payroll changed. Refresh and try again.';
const action = 'project-cost.salary.save';
const cancelAction = 'project-cost.salary.cancel.v2';
function salaryReceiptKey(actorId: string, requestKey: string, version?: 2) {
  if (version !== 2) return requestKey;
  return (
    'project-salary:v2:' +
    createHash('sha256')
      .update(JSON.stringify([actorId, requestKey]))
      .digest('hex')
  );
}

async function authorized(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  if (
    fresh.membershipId !== ctx.membershipId ||
    fresh.role !== ctx.role ||
    fresh.personId !== ctx.personId
  )
    throw new HrError('Membership changed. Reload and try again.', 409);
  if (!fresh.permissions.includes('project_salary.manage')) {
    assertPermission(fresh, 'finance.read');
    assertPermission(fresh, 'payroll.write');
  }
  return fresh;
}
async function salaryPayroll(ctx: HrContext, payrollId: string) {
  if (!ctx.permissions.includes('project_salary.manage'))
    return (await requirePayrollRead(ctx, payrollId, 'management')).payroll;
  const payroll = await payrollRow(ctx, payrollId);
  payrollSnapshot(payroll);
  return payroll;
}
const uncorrectedGuard = (ctx: HrContext, payrollId: string | SQLWrapper) =>
  sql`not exists(select 1 from ${hrPayrollLineage} l where l.company_id=${ctx.companyId} and l.original_payroll_id=${payrollId})`;

async function requireUncorrected(ctx: HrContext, payrollId: string) {
  const [lineage] = await db()
    .select({ id: hrPayrollLineage.id })
    .from(hrPayrollLineage)
    .where(
      and(
        eq(hrPayrollLineage.companyId, ctx.companyId),
        eq(hrPayrollLineage.originalPayrollId, payrollId)
      )
    )
    .limit(1);
  if (lineage)
    throw new HrError(
      'Fixed salary allocation is unavailable after payroll correction.',
      409
    );
}
async function source(ctx: HrContext, payrollId: string, lineId: string) {
  const payroll = await salaryPayroll(ctx, payrollId);
  if (
    payroll.status !== 'approved' ||
    payroll.mode !== 'source' ||
    !payroll.currentCalculationId ||
    payroll.adjustmentCaseId ||
    payroll.replacesPayrollId
  )
    throw new HrError(
      'Only approved standalone source payroll supports fixed salary allocation.',
      409
    );
  await requireUncorrected(ctx, payroll.id);
  const windowSource = payroll.windowId
    ? await prepareSalaryWindowSource(ctx, payroll)
    : undefined;
  const [record] = await db()
    .select({
      calculation: hrPayrollCalculation,
      line: hrPayrollCalculationLine,
    })
    .from(hrPayrollCalculation)
    .innerJoin(
      hrPayrollCalculationLine,
      and(
        eq(hrPayrollCalculationLine.calculationId, hrPayrollCalculation.id),
        eq(hrPayrollCalculationLine.companyId, hrPayrollCalculation.companyId)
      )
    )
    .where(
      and(
        eq(hrPayrollCalculation.id, payroll.currentCalculationId),
        eq(hrPayrollCalculation.payrollId, payroll.id),
        eq(hrPayrollCalculation.personId, payroll.personId),
        eq(hrPayrollCalculation.companyId, ctx.companyId),
        eq(hrPayrollCalculationLine.id, lineId)
      )
    )
    .limit(1);
  if (!record) throw new HrError('Fixed salary line not found.', 404);
  let result: any, line: z.infer<typeof lineSchema>;
  try {
    result = JSON.parse(record.calculation.resultJson);
    line = lineSchema.parse(JSON.parse(record.line.lineJson));
  } catch {
    throw new HrError('Frozen salary source is invalid.', 409);
  }
  const matching = Array.isArray(result?.lines)
    ? result.lines.filter((x: any) => x?.key === line.key)
    : [];
  if (
    matching.length !== 1 ||
    !isDeepStrictEqual(matching[0], JSON.parse(record.line.lineJson)) ||
    record.line.componentKey !== line.key ||
    record.line.category !== line.category ||
    record.line.type !== line.type ||
    record.line.amountCents !== line.amountCents ||
    line.rate.currency !== payroll.currency ||
    result?.totals?.currency !== payroll.currency ||
    result?.totals?.grossCents !== payroll.grossCents ||
    result?.totals?.otherDeductionsCents !== payroll.otherDeductionsCents ||
    result?.totals?.allocatedCents !== payroll.allocatedCents ||
    result?.totals?.netCents !==
      payroll.grossCents - payroll.otherDeductionsCents - payroll.allocatedCents
  )
    throw new HrError('Frozen salary source is inconsistent.', 409);
  return {
    payroll,
    windowGuard: windowSource?.guard,
    ...record,
    value: {
      payrollId: payroll.id,
      calculationId: record.calculation.id,
      lineId: record.line.id,
      personId: payroll.personId,
      period: payroll.period,
      currency: payroll.currency,
      amountCents: line.amountCents,
      ...(windowSource
        ? {
            window: {
              id: windowSource.window.id,
              version: windowSource.window.version,
              startOn: windowSource.window.startOn,
              endOn: windowSource.window.endOn,
              postingMonth: windowSource.window.postingMonth,
              scheduledPayOn: windowSource.window.scheduledPayOn,
              timezone: windowSource.window.timezone,
            },
          }
        : {}),
    },
  };
}
type Source = Awaited<ReturnType<typeof source>>;
function sourceGuard(ctx: HrContext, s: Source) {
  const base = sql`exists(select 1 from ${hrPayroll} p join ${hrPayrollCalculation} c on c.id=${s.calculation.id} and c.company_id=p.company_id and c.payroll_id=p.id and c.person_id=p.person_id join ${hrPayrollCalculationLine} l on l.id=${s.line.id} and l.company_id=c.company_id and l.calculation_id=c.id where p.id=${s.payroll.id} and p.company_id=${ctx.companyId} and p.status='approved' and p.mode='source' and p.version=${s.payroll.version} and p.current_calculation_id=${s.calculation.id} and p.person_id=${s.payroll.personId} and p.period=${s.payroll.period} and p.currency=${s.payroll.currency} and p.gross_cents=${s.payroll.grossCents} and p.other_deductions_cents=${s.payroll.otherDeductionsCents} and p.allocated_cents=${s.payroll.allocatedCents} and p.snapshot_json=${s.payroll.snapshotJson} and p.window_id is ${s.payroll.windowId} and p.adjustment_case_id is null and p.replaces_payroll_id is null and c.result_json=${s.calculation.resultJson} and l.line_json=${s.line.lineJson} and l.component_key=${s.line.componentKey} and l.source_keys_json=${s.line.sourceKeysJson} and l.amount_cents=${s.line.amountCents} and l.category='monthly_salary' and l.type='earning')`;
  return and(base, s.windowGuard, uncorrectedGuard(ctx, s.payroll.id))!;
}
function stateGuard(ctx: HrContext, condition: ReturnType<typeof sql>) {
  return guard({
    table: hrCompany,
    column: 'uen',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message: changed,
  });
}
const sessionGuard = (ctx: HrContext, sessionId?: string) => {
  const g = noticeSessionGuard(ctx, sessionId);
  return g && { ...g, column: 'updatedAt' };
};
async function active(ctx: HrContext, lineId: string) {
  const [row] = await db()
    .select()
    .from(hrProjectSalaryAllocation)
    .where(
      and(
        eq(hrProjectSalaryAllocation.companyId, ctx.companyId),
        eq(hrProjectSalaryAllocation.lineId, lineId),
        eq(hrProjectSalaryAllocation.status, 'active')
      )
    )
    .limit(1);
  return row;
}
function readSaved(
  row: typeof hrProjectSalaryAllocation.$inferSelect | undefined,
  s: Source
) {
  if (!row)
    return {
      revision: 0,
      allocations: [],
      unallocatedCents: s.value.amountCents,
    };
  try {
    if (
      row.payrollId !== s.payroll.id ||
      row.calculationId !== s.calculation.id ||
      !isDeepStrictEqual(JSON.parse(row.sourceJson), s.value)
    )
      throw Error();
    const entries = savedParts.parse(JSON.parse(row.allocationsJson));
    const total = entries.reduce((sum, v) => sum + v.amountCents, 0);
    if (total > s.value.amountCents) throw Error();
    return {
      revision: row.revision,
      allocations: entries,
      unallocatedCents: s.value.amountCents - total,
    };
  } catch {
    throw new HrError('Saved salary allocation is unavailable.', 409);
  }
}
/** Narrow internal primitives shared with the bounded fixed-salary summary. */
export const salarySummarySupport = {
  authorized,
  source,
  active,
  readSaved,
  stateGuard,
  sessionGuard,
};

/** Read-only record of the last attribution saved before an approved revaluation. */
export async function listCorrectedSalaryAllocationHistory(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const { period } = z
    .object({
      period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
    })
    .strict()
    .parse(raw);
  const condition = and(
    eq(hrProjectSalaryAllocation.companyId, fresh.companyId),
    eq(hrProjectSalaryAllocation.status, 'active'),
    eq(hrPayroll.period, period),
    eq(hrPayroll.status, 'approved'),
    eq(hrPayroll.mode, 'source'),
    sql`${hrPayroll.adjustmentCaseId} is null and ${hrPayroll.replacesPayrollId} is null`,
    sql`exists(select 1 from ${hrPayrollLineage} g join ${hrPayrollAdjustment} x on x.company_id=g.company_id and x.lineage_id=g.id and x.original_payroll_id=g.original_payroll_id and x.person_id=g.person_id where g.company_id=${hrPayroll.companyId} and g.original_payroll_id=${hrPayroll.id} and g.person_id=${hrPayroll.personId} and x.status='approved')`
  )!;
  const joined = () =>
    db()
      .select({
        allocation: hrProjectSalaryAllocation,
        payroll: hrPayroll,
        calculation: hrPayrollCalculation,
        line: hrPayrollCalculationLine,
        person: {
          id: hrPerson.id,
          name: hrPerson.fullName,
          code: hrPerson.personnelCode,
        },
      })
      .from(hrProjectSalaryAllocation)
      .innerJoin(
        hrPayroll,
        and(
          eq(hrPayroll.id, hrProjectSalaryAllocation.payrollId),
          eq(hrPayroll.companyId, hrProjectSalaryAllocation.companyId)
        )
      )
      .innerJoin(
        hrPayrollCalculation,
        and(
          eq(hrPayrollCalculation.id, hrProjectSalaryAllocation.calculationId),
          eq(hrPayrollCalculation.companyId, hrPayroll.companyId),
          eq(hrPayrollCalculation.payrollId, hrPayroll.id),
          eq(hrPayrollCalculation.personId, hrPayroll.personId)
        )
      )
      .innerJoin(
        hrPayrollCalculationLine,
        and(
          eq(hrPayrollCalculationLine.id, hrProjectSalaryAllocation.lineId),
          eq(hrPayrollCalculationLine.companyId, hrPayroll.companyId),
          eq(hrPayrollCalculationLine.calculationId, hrPayrollCalculation.id)
        )
      )
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrPayroll.personId),
          eq(hrPerson.companyId, hrPayroll.companyId)
        )
      )
      .where(condition);
  const rows = await joined().orderBy(hrProjectSalaryAllocation.id).limit(101);
  if (rows.length > 100)
    throw new HrError('Corrected allocation history exceeds the limit.', 409);
  const snapshot = z
    .object({
      payrollId: id,
      calculationId: id,
      lineId: id,
      personId: id,
      period: z.string(),
      currency: z.string(),
      amountCents: z.number().int().nonnegative().max(100_000_000),
      window: z
        .object({
          id,
          version: z.number().int().positive(),
          startOn: z.string(),
          endOn: z.string(),
          postingMonth: z.string(),
          scheduledPayOn: z.string(),
          timezone: z.string(),
        })
        .strict()
        .optional(),
    })
    .strict();
  const items = rows.map(
    ({
      allocation: a,
      payroll: p,
      calculation: c,
      line: l,
      person,
    }: {
      allocation: typeof hrProjectSalaryAllocation.$inferSelect;
      payroll: typeof hrPayroll.$inferSelect;
      calculation: typeof hrPayrollCalculation.$inferSelect;
      line: typeof hrPayrollCalculationLine.$inferSelect;
      person: { id: string; name: string; code: string | null };
    }) => {
      try {
        payrollSnapshot(p);
        const original = snapshot.parse(JSON.parse(a.sourceJson));
        const line = lineSchema.parse(JSON.parse(l.lineJson));
        const result = JSON.parse(c.resultJson);
        const entries = savedParts.parse(JSON.parse(a.allocationsJson));
        const total = entries.reduce((sum, part) => sum + part.amountCents, 0);
        const matching = Array.isArray(result?.lines)
          ? result.lines.filter((v: any) => v?.key === line.key)
          : [];
        if (
          p.currentCalculationId !== c.id ||
          original.payrollId !== p.id ||
          original.calculationId !== c.id ||
          original.lineId !== l.id ||
          original.personId !== p.personId ||
          original.period !== p.period ||
          original.currency !== p.currency ||
          original.amountCents !== l.amountCents ||
          (p.windowId ?? null) !== (original.window?.id ?? null) ||
          (original.window && original.window.postingMonth !== p.period) ||
          l.componentKey !== line.key ||
          l.category !== line.category ||
          l.type !== line.type ||
          l.amountCents !== line.amountCents ||
          line.rate.currency !== p.currency ||
          matching.length !== 1 ||
          !isDeepStrictEqual(matching[0], JSON.parse(l.lineJson)) ||
          result?.totals?.currency !== p.currency ||
          result?.totals?.grossCents !== p.grossCents ||
          result?.totals?.otherDeductionsCents !== p.otherDeductionsCents ||
          result?.totals?.allocatedCents !== p.allocatedCents ||
          result?.totals?.netCents !==
            p.grossCents - p.otherDeductionsCents - p.allocatedCents ||
          total > original.amountCents
        )
          throw Error();
        return {
          person,
          source: original,
          revision: a.revision,
          savedAt: a.createdAt,
          allocations: entries,
          unallocatedCents: original.amountCents - total,
        };
      } catch {
        throw new HrError('Corrected allocation history is unavailable.', 409);
      }
    }
  );
  const proof = JSON.stringify(rows);
  if (Buffer.byteLength(proof, 'utf8') > 1_000_000)
    throw new HrError('Corrected allocation history is too large.', 409);
  const joins = sql`from ${hrProjectSalaryAllocation} a join ${hrPayroll} p on p.id=a.payroll_id and p.company_id=a.company_id join ${hrPayrollCalculation} c on c.id=a.calculation_id and c.company_id=p.company_id and c.payroll_id=p.id and c.person_id=p.person_id join ${hrPayrollCalculationLine} l on l.id=a.line_id and l.company_id=p.company_id and l.calculation_id=c.id join ${hrPerson} person on person.id=p.person_id and person.company_id=p.company_id`;
  const eligible = sql`a.company_id=${fresh.companyId} and a.status='active' and p.period=${period} and p.status='approved' and p.mode='source' and p.adjustment_case_id is null and p.replaces_payroll_id is null and exists(select 1 from ${hrPayrollLineage} g join ${hrPayrollAdjustment} x on x.company_id=g.company_id and x.lineage_id=g.id and x.original_payroll_id=g.original_payroll_id and x.person_id=g.person_id where g.company_id=p.company_id and g.original_payroll_id=p.id and g.person_id=p.person_id and x.status='approved')`;
  const unchanged = sql`(select count(*) from ${hrProjectSalaryAllocation} a join ${hrPayroll} p on p.id=a.payroll_id and p.company_id=a.company_id where ${eligible})=${rows.length}
    and (select count(*) ${joins} where ${eligible})=${rows.length}
    and not exists(select 1 from json_each(${proof}) j where not exists(select 1 ${joins} where ${eligible}
      and (a.id=json_extract(j.value,'$.allocation.id') and a.payroll_id=json_extract(j.value,'$.allocation.payrollId') and a.calculation_id=json_extract(j.value,'$.allocation.calculationId') and a.line_id=json_extract(j.value,'$.allocation.lineId') and a.revision=json_extract(j.value,'$.allocation.revision'))
      and (a.source_json=json_extract(j.value,'$.allocation.sourceJson') and a.allocations_json=json_extract(j.value,'$.allocation.allocationsJson') and a.created_at=json_extract(j.value,'$.allocation.createdAt'))
      and (p.id=json_extract(j.value,'$.payroll.id') and p.version=json_extract(j.value,'$.payroll.version') and p.current_calculation_id is json_extract(j.value,'$.payroll.currentCalculationId') and p.person_id=json_extract(j.value,'$.payroll.personId') and p.window_id is json_extract(j.value,'$.payroll.windowId'))
      and (p.currency=json_extract(j.value,'$.payroll.currency') and p.gross_cents=json_extract(j.value,'$.payroll.grossCents') and p.other_deductions_cents=json_extract(j.value,'$.payroll.otherDeductionsCents') and p.allocated_cents=json_extract(j.value,'$.payroll.allocatedCents') and p.snapshot_json is json_extract(j.value,'$.payroll.snapshotJson'))
      and (c.result_json=json_extract(j.value,'$.calculation.resultJson') and l.line_json=json_extract(j.value,'$.line.lineJson') and l.component_key=json_extract(j.value,'$.line.componentKey') and l.amount_cents=json_extract(j.value,'$.line.amountCents') and l.category=json_extract(j.value,'$.line.category') and l.type=json_extract(j.value,'$.line.type'))
      and (person.full_name=json_extract(j.value,'$.person.name') and person.personnel_code is json_extract(j.value,'$.person.code'))))`;
  await atomic(() => [
    permissionGuard(fresh),
    sessionGuard(fresh, sessionId),
    stateGuard(fresh, unchanged),
  ]);
  return { period, items, historical: true as const };
}
function revisionGuard(
  ctx: HrContext,
  lineId: string,
  row: typeof hrProjectSalaryAllocation.$inferSelect | undefined
) {
  return row
    ? sql`exists(select 1 from ${hrProjectSalaryAllocation} where ${hrProjectSalaryAllocation.id}=${row.id} and ${hrProjectSalaryAllocation.companyId}=${ctx.companyId} and ${hrProjectSalaryAllocation.lineId}=${lineId} and ${hrProjectSalaryAllocation.status}='active' and ${hrProjectSalaryAllocation.revision}=${row.revision} and ${hrProjectSalaryAllocation.sourceJson}=${row.sourceJson} and ${hrProjectSalaryAllocation.allocationsJson}=${row.allocationsJson})`
    : sql`not exists(select 1 from ${hrProjectSalaryAllocation} where ${hrProjectSalaryAllocation.companyId}=${ctx.companyId} and ${hrProjectSalaryAllocation.lineId}=${lineId} and ${hrProjectSalaryAllocation.status}='active')`;
}
/** Search only eligible payroll identifiers and current employee labels, never gross or net pay. */
export async function listProjectSalaryPayrolls(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const p = z
    .object({
      period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
      search: z.string().trim().max(100).default(''),
      after: id.optional(),
      limit: z.number().int().min(1).max(50).default(25),
      includeWindows: z.boolean().default(false),
    })
    .strict()
    .parse(raw);
  const condition = and(
    eq(hrPayroll.companyId, fresh.companyId),
    eq(hrPayroll.period, p.period),
    eq(hrPayroll.status, 'approved'),
    eq(hrPayroll.mode, 'source'),
    eq(hrPayroll.currency, 'SGD'),
    uncorrectedGuard(fresh, hrPayroll.id),
    sql`${hrPayroll.currentCalculationId} is not null and ${hrPayroll.adjustmentCaseId} is null and ${hrPayroll.replacesPayrollId} is null`,
    p.includeWindows
      ? sql`(${hrPayroll.windowId} is null or (exists(select 1 from ${hrPayrollWindow} w where w.id=${hrPayroll.windowId} and w.company_id=${hrPayroll.companyId} and w.person_id=${hrPayroll.personId} and w.kind='regular' and w.current_payroll_id=${hrPayroll.id} and w.posting_month=${hrPayroll.period}) and not exists(select 1 from ${hrPayrollLineage} l where l.company_id=${hrPayroll.companyId} and l.original_payroll_id=${hrPayroll.id})))`
      : sql`${hrPayroll.windowId} is null`,
    p.after ? gt(hrPayroll.id, p.after) : undefined,
    p.search
      ? sql`(instr(lower(${hrPerson.fullName}), lower(${p.search})) > 0 or instr(lower(${hrPerson.personnelCode}), lower(${p.search})) > 0 or instr(lower(coalesce(${hrEmployeeLogin.employeeNumber},'')), lower(${p.search})) > 0)`
      : undefined,
    sql`exists(select 1 from ${hrPayrollCalculation} c join ${hrPayrollCalculationLine} l on l.company_id=c.company_id and l.calculation_id=c.id where c.id=${hrPayroll.currentCalculationId} and c.company_id=${fresh.companyId} and c.payroll_id=${hrPayroll.id} and c.person_id=${hrPayroll.personId} and l.category='monthly_salary' and l.type='earning')`
  )!;
  const from = () =>
    db()
      .select({
        id: hrPayroll.id,
        version: hrPayroll.version,
        personId: hrPerson.id,
        fullName: hrPerson.fullName,
        personnelCode: hrPerson.personnelCode,
        employeeNumber: hrEmployeeLogin.employeeNumber,
        calculationId: hrPayroll.currentCalculationId,
        currency: hrPayroll.currency,
        window: {
          id: hrPayrollWindow.id,
          version: hrPayrollWindow.version,
          startOn: hrPayrollWindow.startOn,
          endOn: hrPayrollWindow.endOn,
          postingMonth: hrPayrollWindow.postingMonth,
        },
      })
      .from(hrPayroll)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrPayroll.personId),
          eq(hrPerson.companyId, hrPayroll.companyId)
        )
      )
      .leftJoin(
        hrEmployeeLogin,
        and(
          eq(hrEmployeeLogin.companyId, hrPerson.companyId),
          eq(hrEmployeeLogin.personId, hrPerson.id)
        )
      )
      .leftJoin(
        hrPayrollWindow,
        and(
          eq(hrPayrollWindow.id, hrPayroll.windowId),
          eq(hrPayrollWindow.companyId, hrPayroll.companyId)
        )
      )
      .where(condition);
  const rows = await from()
    .orderBy(hrPayroll.id)
    .limit(p.limit + 1);
  const proof = JSON.stringify(rows);
  const ids = JSON.stringify(rows.map((v: any) => v.id));
  const joins = sql`from ${hrPayroll} inner join ${hrPerson} on ${hrPerson.id}=${hrPayroll.personId} and ${hrPerson.companyId}=${hrPayroll.companyId} left join ${hrEmployeeLogin} on ${hrEmployeeLogin.companyId}=${hrPerson.companyId} and ${hrEmployeeLogin.personId}=${hrPerson.id} left join ${hrPayrollWindow} on ${hrPayrollWindow.id}=${hrPayroll.windowId} and ${hrPayrollWindow.companyId}=${hrPayroll.companyId}`;
  const unchanged = sql`(select coalesce(json_group_array(v.id),'[]') from (select ${hrPayroll.id} as id ${joins} where ${condition} order by ${hrPayroll.id} limit ${p.limit + 1}) v)=${ids}
    and not exists(select 1 from json_each(${proof}) j where not exists(select 1 ${joins} where ${condition} and ${hrPayroll.id}=json_extract(j.value,'$.id') and ${hrPayroll.version}=json_extract(j.value,'$.version') and ${hrPerson.id}=json_extract(j.value,'$.personId') and ${hrPerson.fullName}=json_extract(j.value,'$.fullName') and ${hrPerson.personnelCode}=json_extract(j.value,'$.personnelCode') and ${hrEmployeeLogin.employeeNumber} is json_extract(j.value,'$.employeeNumber') and ${hrPayroll.currentCalculationId}=json_extract(j.value,'$.calculationId') and ${hrPayroll.currency}=json_extract(j.value,'$.currency') and ((json_extract(j.value,'$.window.id') is null and ${hrPayroll.windowId} is null) or (${hrPayrollWindow.id}=json_extract(j.value,'$.window.id') and ${hrPayrollWindow.version}=json_extract(j.value,'$.window.version') and ${hrPayrollWindow.startOn}=json_extract(j.value,'$.window.startOn') and ${hrPayrollWindow.endOn}=json_extract(j.value,'$.window.endOn') and ${hrPayrollWindow.postingMonth}=json_extract(j.value,'$.window.postingMonth')))))`;
  await atomic(() => [
    permissionGuard(fresh),
    sessionGuard(fresh, sessionId),
    stateGuard(fresh, unchanged),
  ]);
  return {
    items: rows.slice(0, p.limit).map((v: any) => ({
      id: v.id,
      version: v.version,
      personId: v.personId,
      name: v.fullName,
      employeeNumber: v.employeeNumber || v.personnelCode,
      period: p.period,
      currency: v.currency,
      ...(p.includeWindows && v.window ? { window: v.window } : {}),
    })),
    nextCursor: rows.length > p.limit ? rows[p.limit - 1]!.id : null,
  };
}

/** Projects available to a payroll manager; bounded cursor, no tenant directory access required. */
export async function listProjectSalaryProjects(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const p = z
    .object({
      after: id.optional(),
      limit: z.number().int().min(1).max(100).default(100),
    })
    .strict()
    .parse(raw);
  const condition = and(
    eq(hrProjectCostProject.companyId, fresh.companyId),
    eq(hrProjectCostProject.status, 'active'),
    p.after ? gt(hrProjectCostProject.id, p.after) : undefined
  )!;
  const rows = await db()
    .select()
    .from(hrProjectCostProject)
    .where(condition)
    .orderBy(hrProjectCostProject.id)
    .limit(p.limit + 1);
  const [count] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(hrProjectCostProject)
    .where(condition);
  const proof = JSON.stringify(
    rows.map((v: any) => ({
      id: v.id,
      version: v.version,
      name: v.name,
      code: v.code,
      translations: v.nameTranslationsJson,
    }))
  );
  const unchanged = sql`(select count(*) from ${hrProjectCostProject} where ${condition})=${Number(count.total)} and not exists(select 1 from json_each(${proof}) j where not exists(select 1 from ${hrProjectCostProject} p where p.company_id=${fresh.companyId} and p.status='active' and p.id=json_extract(j.value,'$.id') and p.version=json_extract(j.value,'$.version') and p.name=json_extract(j.value,'$.name') and p.code=json_extract(j.value,'$.code') and p.name_translations_json=json_extract(j.value,'$.translations')))`;
  await atomic(() => [
    permissionGuard(fresh),
    sessionGuard(fresh, sessionId),
    stateGuard(fresh, unchanged),
  ]);
  const page = rows.slice(0, p.limit);
  return {
    items: page.map((v: any) => ({
      id: v.id,
      version: v.version,
      code: v.code,
      name: v.name,
      nameTranslations: readTeamTranslations(v.nameTranslationsJson),
    })),
    nextCursor: rows.length > p.limit ? page.at(-1)!.id : null,
  };
}

/** Enumerate every fixed-salary line for one approved payroll, or fail on capacity. */
export async function listProjectSalaryLines(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const p = z.object({ payrollId: id }).strict().parse(raw);
  const payroll = await salaryPayroll(fresh, p.payrollId);
  if (
    payroll.status !== 'approved' ||
    payroll.mode !== 'source' ||
    !payroll.currentCalculationId ||
    payroll.adjustmentCaseId ||
    payroll.replacesPayrollId
  )
    throw new HrError(
      'Only approved standalone source payroll supports fixed salary allocation.',
      409
    );
  const windowSource = payroll.windowId
    ? await prepareSalaryWindowSource(fresh, payroll)
    : undefined;
  await requireUncorrected(fresh, payroll.id);
  const condition = and(
    eq(hrPayrollCalculationLine.companyId, fresh.companyId),
    eq(hrPayrollCalculationLine.calculationId, payroll.currentCalculationId),
    eq(hrPayrollCalculationLine.category, 'monthly_salary'),
    eq(hrPayrollCalculationLine.type, 'earning')
  )!;
  const rows = await db()
    .select({ id: hrPayrollCalculationLine.id })
    .from(hrPayrollCalculationLine)
    .where(condition)
    .limit(21);
  if (rows.length > 20)
    throw new HrError('Too many fixed salary lines. Contact support.', 409);
  const sources = await Promise.all(
    rows.map((row: any) => source(fresh, p.payrollId, row.id))
  );
  const current = await Promise.all(
    sources.map((s) => active(fresh, s.line.id))
  );
  const items = sources.map((s, index) => ({
    source: s.value,
    payrollVersion: s.payroll.version,
    ...readSaved(current[index], s),
  }));
  const membership = sql`(select count(*) from ${hrPayrollCalculationLine} where ${condition})=${rows.length}`;
  const payrollUnchanged = sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.companyId}=${fresh.companyId} and ${hrPayroll.id}=${payroll.id} and ${hrPayroll.version}=${payroll.version} and ${hrPayroll.status}='approved' and ${hrPayroll.mode}='source' and ${hrPayroll.currentCalculationId}=${payroll.currentCalculationId} and ${hrPayroll.snapshotJson}=${payroll.snapshotJson})`;
  // Bind the whole bounded set in one JSON argument instead of repeating each
  // field as a parameter, which can exceed D1's 100-parameter limit.
  const proof = JSON.stringify(
    sources.map((s, index) => ({
      lineId: s.line.id,
      lineJson: s.line.lineJson,
      amount: s.line.amountCents,
      key: s.line.componentKey,
      allocationId: current[index]?.id ?? null,
      revision: current[index]?.revision ?? null,
      sourceJson: current[index]?.sourceJson ?? null,
      allocationsJson: current[index]?.allocationsJson ?? null,
    }))
  );
  const lineSetUnchanged = sql`not exists(select 1 from json_each(${proof}) j where not exists(
    select 1 from ${hrPayrollCalculationLine} l
    where l.company_id=${fresh.companyId} and l.calculation_id=${payroll.currentCalculationId}
      and l.id=json_extract(j.value,'$.lineId') and l.line_json=json_extract(j.value,'$.lineJson')
      and l.amount_cents=json_extract(j.value,'$.amount') and l.component_key=json_extract(j.value,'$.key')
      and l.category='monthly_salary' and l.type='earning'
      and ((json_extract(j.value,'$.allocationId') is null and not exists(select 1 from ${hrProjectSalaryAllocation} a where a.company_id=${fresh.companyId} and a.line_id=l.id and a.status='active'))
      or exists(select 1 from ${hrProjectSalaryAllocation} a where a.company_id=${fresh.companyId} and a.line_id=l.id and a.status='active' and a.id=json_extract(j.value,'$.allocationId') and a.revision=json_extract(j.value,'$.revision') and a.source_json=json_extract(j.value,'$.sourceJson') and a.allocations_json=json_extract(j.value,'$.allocationsJson')))
  ))`;
  await atomic(() => [
    permissionGuard(fresh),
    sessionGuard(fresh, sessionId),
    stateGuard(
      fresh,
      and(
        membership,
        payrollUnchanged,
        windowSource?.guard,
        uncorrectedGuard(fresh, payroll.id),
        lineSetUnchanged,
        sources.length ? sourceGuard(fresh, sources[0]!) : sql`1`
      )!
    ),
  ]);
  return { payrollId: payroll.id, items };
}
export async function readProjectSalaryAllocation(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const p = z.object({ payrollId: id, lineId: id }).strict().parse(raw);
  const s = await source(fresh, p.payrollId, p.lineId),
    row = await active(fresh, p.lineId);
  const result = {
    source: s.value,
    payrollVersion: s.payroll.version,
    ...readSaved(row, s),
  };
  await atomic(() => [
    permissionGuard(fresh),
    sessionGuard(fresh, sessionId),
    stateGuard(
      fresh,
      and(sourceGuard(fresh, s), revisionGuard(fresh, p.lineId, row))!
    ),
  ]);
  return result;
}
/** A missing receipt cannot rule out an in-flight request committing later. */
export async function checkProjectSalaryReceipt(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const { requestKey, recoveryVersion } = z
    .object({
      requestKey: z.string().uuid(),
      recoveryVersion: z.literal(2).optional(),
    })
    .strict()
    .parse(raw);
  const storedKey = salaryReceiptKey(fresh.userId, requestKey, recoveryVersion);
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, fresh.companyId),
        eq(hrOperationReceipt.actorId, fresh.userId),
        eq(hrOperationReceipt.requestKey, storedKey)
      )
    )
    .limit(1);
  if (!receipt) {
    await atomic(() => [
      permissionGuard(fresh),
      sessionGuard(fresh, sessionId),
    ]);
    return { outcome: 'unresolved' as const };
  }
  if (
    receipt.action === cancelAction &&
    recoveryVersion === 2 &&
    receipt.resultJson === '{"outcome":"cancelled"}' &&
    receipt.fingerprint === 'cancelled'
  ) {
    await atomic(() => [
      permissionGuard(fresh),
      sessionGuard(fresh, sessionId),
      stateGuard(
        fresh,
        sql`exists(select 1 from ${hrOperationReceipt} r where r.id=${receipt.id} and r.company_id=${fresh.companyId} and r.actor_id=${fresh.userId} and r.action=${cancelAction} and r.request_key=${storedKey} and r.fingerprint='cancelled' and r.result_json=${receipt.resultJson})`
      ),
    ]);
    return { outcome: 'cancelled' as const };
  }
  if (receipt.action !== action && recoveryVersion !== 2) {
    await atomic(() => [
      permissionGuard(fresh),
      sessionGuard(fresh, sessionId),
    ]);
    return { outcome: 'unresolved' as const };
  }
  if (receipt.action !== action)
    throw new HrError('Salary allocation receipt is unavailable.', 409);
  let result: { id: string; revision: number };
  try {
    result = z
      .object({ id, revision: z.number().int().positive() })
      .strict()
      .parse(JSON.parse(receipt.resultJson));
  } catch {
    throw new HrError('Salary allocation receipt is unavailable.', 409);
  }
  await atomic(() => [
    permissionGuard(fresh),
    sessionGuard(fresh, sessionId),
    stateGuard(
      fresh,
      sql`exists(select 1 from ${hrOperationReceipt} r where r.id=${receipt.id} and r.company_id=${fresh.companyId} and r.actor_id=${fresh.userId} and r.action=${action} and r.request_key=${storedKey} and r.fingerprint=${receipt.fingerprint} and r.result_json=${receipt.resultJson}) and exists(select 1 from ${hrProjectSalaryAllocation} a where a.id=${result.id} and a.company_id=${fresh.companyId} and a.created_by=${fresh.userId} and a.revision=${result.revision})`
    ),
  ]);
  return { outcome: 'confirmed' as const };
}

/** Only version 2 uses actor-bound keys and can safely establish a cancellation tombstone. */
export async function cancelProjectSalaryRequest(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const { requestKey } = z
    .object({ requestKey: z.string().uuid(), recoveryVersion: z.literal(2) })
    .strict()
    .parse(raw);
  const input = { requestKey, recoveryVersion: 2 as const };
  const before = await checkProjectSalaryReceipt(fresh, input, sessionId);
  if (before.outcome !== 'unresolved') return before;
  try {
    await atomic((q) => [
      permissionGuard(fresh),
      sessionGuard(fresh, sessionId),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: fresh.companyId,
        actorId: fresh.userId,
        requestKey: salaryReceiptKey(fresh.userId, requestKey, 2),
        action: cancelAction,
        fingerprint: 'cancelled',
        resultJson: '{"outcome":"cancelled"}',
        createdAt: Date.now(),
      }),
    ]);
  } catch (error) {
    const after = await checkProjectSalaryReceipt(fresh, input, sessionId);
    if (after.outcome === 'unresolved') throw error;
    return after;
  }
  return checkProjectSalaryReceipt(fresh, input, sessionId);
}

export async function saveProjectSalaryAllocation(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const p = request.parse(raw),
    { idempotencyKey, ...body } = p;
  if (p.recoveryVersion === 2) z.string().uuid().parse(idempotencyKey);
  const storedKey = salaryReceiptKey(
    fresh.userId,
    idempotencyKey,
    p.recoveryVersion
  );
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, fresh.companyId),
        eq(hrOperationReceipt.requestKey, storedKey)
      )
    )
    .limit(1);
  if (
    receipt?.actorId === fresh.userId &&
    receipt.action === cancelAction &&
    p.recoveryVersion === 2
  )
    throw new HrError('This operation was cancelled. Start again.', 409);
  const s = await source(fresh, p.payrollId, p.lineId);
  if (receipt) {
    if (
      receipt.actorId !== fresh.userId ||
      receipt.action !== action ||
      receipt.fingerprint !== fingerprint
    )
      throw new HrError(
        'Idempotency key already used for a different request.',
        409
      );
    let result: { id: string; revision: number };
    try {
      result = z
        .object({ id, revision: z.number().int().positive() })
        .strict()
        .parse(JSON.parse(receipt.resultJson));
    } catch {
      throw new HrError('Salary allocation receipt is unavailable.', 409);
    }
    const receiptUnchanged = sql`exists(select 1 from ${hrOperationReceipt} r where r.id=${receipt.id} and r.company_id=${fresh.companyId} and r.actor_id=${fresh.userId} and r.request_key=${storedKey} and r.action=${action} and r.fingerprint=${fingerprint} and r.result_json=${receipt.resultJson})
      and exists(select 1 from ${hrProjectSalaryAllocation} a where a.id=${result.id} and a.company_id=${fresh.companyId} and a.payroll_id=${s.payroll.id} and a.calculation_id=${s.calculation.id} and a.line_id=${s.line.id} and a.revision=${result.revision})`;
    await atomic(() => [
      permissionGuard(fresh),
      sessionGuard(fresh, sessionId),
      stateGuard(fresh, and(sourceGuard(fresh, s), receiptUnchanged)!),
    ]);
    return result;
  }
  if (s.payroll.version !== p.expectedPayrollVersion)
    throw new HrError(changed, 409);
  const total = p.allocations.reduce((sum, v) => sum + v.amountCents, 0);
  if (total > s.value.amountCents)
    throw new HrError('Allocated amount exceeds the fixed salary.', 400);
  const old = await active(fresh, p.lineId);
  readSaved(old, s);
  if ((old?.revision ?? 0) !== p.expectedRevision)
    throw new HrError(changed, 409);
  const projects = p.allocations.length
    ? await db()
        .select()
        .from(hrProjectCostProject)
        .where(
          and(
            eq(hrProjectCostProject.companyId, fresh.companyId),
            inArray(
              hrProjectCostProject.id,
              p.allocations.map((x) => x.projectId)
            )
          )
        )
    : [];
  if (
    projects.length !== p.allocations.length ||
    projects.some((v: any) => v.status !== 'active')
  )
    throw new HrError('Choose active projects in this company.', 400);
  const byId = new Map(projects.map((v: any) => [v.id, v]));
  const saved = p.allocations.map((v) => {
    const project: any = byId.get(v.projectId)!;
    return {
      ...v,
      project: {
        id: project.id,
        version: project.version,
        code: project.code,
        name: project.name,
        nameTranslations: readTeamTranslations(project.nameTranslationsJson),
      },
    };
  });
  const proof = JSON.stringify(
    saved.map((v) => ({ id: v.project.id, version: v.project.version }))
  );
  const projectGuard = sql`not exists(select 1 from json_each(${proof}) j where not exists(select 1 from ${hrProjectCostProject} p where p.company_id=${fresh.companyId} and p.id=json_extract(j.value,'$.id') and p.version=json_extract(j.value,'$.version') and p.status='active'))`;
  const newId = getUuid(),
    revision = p.expectedRevision + 1,
    now = Date.now(),
    result = { id: newId, revision };
  try {
    await atomic((q) => [
      permissionGuard(fresh),
      sessionGuard(fresh, sessionId),
      stateGuard(
        fresh,
        and(
          sourceGuard(fresh, s),
          revisionGuard(fresh, p.lineId, old),
          projectGuard
        )!
      ),
      old &&
        q
          .update(hrProjectSalaryAllocation)
          .set({ status: 'superseded' })
          .where(eq(hrProjectSalaryAllocation.id, old.id)),
      q.insert(hrProjectSalaryAllocation).values({
        id: newId,
        companyId: fresh.companyId,
        payrollId: s.payroll.id,
        calculationId: s.calculation.id,
        lineId: s.line.id,
        revision,
        status: 'active',
        sourceJson: JSON.stringify(s.value),
        allocationsJson: JSON.stringify(saved),
        createdBy: fresh.userId,
        createdAt: now,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(fresh, {
          personId: s.payroll.personId,
          entityType: 'project_salary_allocation',
          entityId: newId,
          action,
          before: old ? { id: old.id, revision: old.revision } : null,
          after: { payrollId: s.payroll.id, lineId: s.line.id, revision },
          sensitivity: 'finance',
        })
      ),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: fresh.companyId,
        actorId: fresh.userId,
        requestKey: storedKey,
        action,
        fingerprint,
        resultJson: JSON.stringify(result),
        createdAt: now,
      }),
    ]);
  } catch (error) {
    if (p.recoveryVersion === 2) {
      const state = await checkProjectSalaryReceipt(
        fresh,
        { requestKey: idempotencyKey, recoveryVersion: 2 },
        sessionId
      );
      if (state.outcome === 'cancelled')
        throw new HrError('This operation was cancelled. Start again.', 409);
      if (state.outcome === 'confirmed')
        return saveProjectSalaryAllocation(fresh, raw, sessionId);
    }
    throw error;
  }
  return result;
}
