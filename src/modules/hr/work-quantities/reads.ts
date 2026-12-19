import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrAttendanceCalculation } from '@/config/db/hr-attendance-schema';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrWorkQuantityStatement as statements } from '@/config/db/hr-work-quantity-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkQuantityConfiguration,
  WorkQuantityPreview,
  WorkQuantityStatement,
  WorkQuantityStatementSummary,
} from '@/config/hr/work-quantities';

import { calculationHistoryCondition } from '../attendance/calculation-history';
import { readBatch } from '../read-batch';
import { timesheetReadCondition } from '../time-access';
import { statementReadCondition, statementRow } from './access';
import { prepareQuantityPayrollProtection } from './payroll-protection';
import { prepareQuantityPreview } from './preview';
import {
  canManage,
  companyTimezone,
  current,
  HrError,
  id,
  limits,
  manager,
  paging,
  policyTable,
  statementMode,
  type StatementRow,
} from './shared';

export async function quantityReader(ctx: HrContext) {
  await current(ctx);
  if (
    !canManage(ctx) &&
    !(ctx.personId && ctx.permissions.includes('self.read')) &&
    !(ctx.role === 'foreman' && ctx.permissions.includes('attendance.review'))
  )
    throw new HrError('Permission denied.', 403);
}
export async function configuration(
  ctx: HrContext
): Promise<WorkQuantityConfiguration> {
  await quantityReader(ctx);
  const [a, b] = [policyTable('adjustment'), policyTable('allowance')],
    [[c], [state]] = await readBatch<
      [Array<{ timezone: string }>, Array<{ configured: number }>]
    >([
      db()
        .select({ timezone: hrCompany.timezone })
        .from(hrCompany)
        .where(eq(hrCompany.id, ctx.companyId)),
      db()
        .select({
          configured: sql<number>`exists(select 1 from ${a} where ${a.companyId}=${ctx.companyId} and ${a.status}='published') or exists(select 1 from ${b} where ${b.companyId}=${ctx.companyId} and ${b.status}='published')`,
        })
        .from(sql`(select 1)`),
    ]);
  if (!c) throw new HrError('Company access denied', 403);
  await current(ctx);
  return {
    canManage: canManage(ctx),
    canConfirm: ctx.permissions.includes('work_quantities.confirm'),
    canReadTeam: canManage(ctx) || ctx.role === 'foreman',
    personId: ctx.personId ?? null,
    timezone: c.timezone,
    status: state.configured ? 'configured' : 'not_configured',
    unsupported: ['public_holiday_entitlement_credit', 'payroll_adoption'],
    limits,
  };
}
export async function people(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const p = paging.parse(raw),
    search = z
      .string()
      .trim()
      .refine((v) => Buffer.byteLength(v, 'utf8') <= 160)
      .default('')
      .parse(raw.search),
    where = and(
      eq(hrPerson.companyId, ctx.companyId),
      search
        ? sql`(instr(lower(${hrPerson.fullName}),lower(${search}))>0 or instr(lower(${hrPerson.personnelCode}),lower(${search}))>0)`
        : undefined
    );
  const [rows, total] = await readBatch<
    [
      Array<{ id: string; name: string; personCode: string }>,
      Array<{ total: number }>,
    ]
  >([
    db()
      .select({
        id: hrPerson.id,
        name: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
      })
      .from(hrPerson)
      .where(where)
      .orderBy(hrPerson.fullName, hrPerson.id)
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(hrPerson)
      .where(where),
  ]);
  await current(ctx);
  return { ...p, total: Number(total[0].total), items: rows };
}
const summary = (
  row: StatementRow,
  personName: string
): WorkQuantityStatementSummary => ({
  id: row.id,
  version: row.version,
  personId: row.personId,
  personName,
  startOn: row.startOn,
  endOn: row.endOn,
  status: row.status as WorkQuantityStatementSummary['status'],
  createdAt: row.createdAt,
  confirmedAt: row.confirmedAt,
  sourceCurrent: null,
  canOpen: true,
});
export async function statementList(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  await quantityReader(ctx);
  const p = paging.parse(raw),
    scope = z.enum(['mine', 'team']).default('mine').parse(raw.scope),
    status = raw.status
      ? z
          .enum(['draft', 'confirmed', 'cancelled', 'superseded'])
          .parse(raw.status)
      : undefined,
    personId = raw.personId ? id.parse(raw.personId) : undefined,
    confirmedOnly = raw.confirmedOnly === true || raw.confirmedOnly === 'true';
  if (
    raw.confirmedOnly !== undefined &&
    !['true', 'false', true, false].includes(raw.confirmedOnly as string)
  )
    throw new HrError('Invalid confirmed-only filter.');
  if (scope === 'team' && !canManage(ctx) && ctx.role !== 'foreman')
    throw new HrError('Permission denied.', 403);
  const where = and(
    statementReadCondition(ctx),
    scope === 'mine'
      ? ctx.personId
        ? eq(statements.personId, ctx.personId)
        : sql`0`
      : undefined,
    personId ? eq(statements.personId, personId) : undefined,
    status ? eq(statements.status, status) : undefined,
    confirmedOnly ? sql`${statements.confirmedAt} is not null` : undefined
  );
  const [rows, totals] = await readBatch<
    [
      Array<{
        id: string;
        version: number;
        personId: string;
        personName: string;
        startOn: string;
        endOn: string;
        status: string;
        createdAt: number;
        confirmedAt: number | null;
      }>,
      Array<{ total: number }>,
    ]
  >([
    db()
      .select({
        id: statements.id,
        version: statements.version,
        personId: statements.personId,
        personName: hrPerson.fullName,
        startOn: statements.startOn,
        endOn: statements.endOn,
        status: statements.status,
        createdAt: statements.createdAt,
        confirmedAt: statements.confirmedAt,
      })
      .from(statements)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, statements.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(where)
      .orderBy(desc(statements.createdAt), desc(statements.id))
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(statements)
      .where(where),
  ]);
  await current(ctx);
  if (rows.length) {
    const visible = await db()
      .select({ id: statements.id })
      .from(statements)
      .where(
        and(
          statementReadCondition(ctx),
          sql`${statements.id} in(select value from json_each(${JSON.stringify(rows.map((r) => r.id))}))`
        )
      );
    if (visible.length !== rows.length)
      throw new HrError(
        'Quantity statement scope changed. Refresh and try again.',
        409
      );
  }
  return {
    ...p,
    total: Number(totals[0].total),
    items: rows.map((r) => ({ ...r, sourceCurrent: null, canOpen: true })),
  };
}
async function sourcePermissions(ctx: HrContext, preview: WorkQuantityPreview) {
  const tids = JSON.stringify(
      preview.sourceReferences
        .filter((r) => r.type === 'timesheet')
        .map((r) => r.id)
    ),
    cids = JSON.stringify(
      preview.sourceReferences
        .filter((r) => r.type === 'attendance_calculation')
        .map((r) => r.id)
    );
  const [times, calcs] = await readBatch<
    [Array<{ id: string }>, Array<{ id: string }>]
  >([
    db()
      .select({ id: hrTimesheet.id })
      .from(hrTimesheet)
      .where(
        and(
          eq(hrTimesheet.companyId, ctx.companyId),
          sql`${hrTimesheet.id} in(select value from json_each(${tids}))`,
          timesheetReadCondition(ctx)
        )
      ),
    db()
      .select({ id: hrAttendanceCalculation.id })
      .from(hrAttendanceCalculation)
      .where(
        and(
          eq(hrAttendanceCalculation.companyId, ctx.companyId),
          sql`${hrAttendanceCalculation.id} in(select value from json_each(${cids}))`,
          calculationHistoryCondition(
            ctx,
            sql`${hrAttendanceCalculation.personId}`,
            sql`${hrAttendanceCalculation.resultJson}`,
            sql`${hrAttendanceCalculation.sourceJson}`
          )
        )
      ),
  ]);
  const allowedTime = new Set(times.map((t) => t.id)),
    allowedCalc = new Set(calcs.map((c) => c.id));
  return preview.sourceReferences.map((r) => ({
    ...r,
    canOpen: (r.type === 'timesheet' ? allowedTime : allowedCalc).has(r.id),
  }));
}
export async function statementDetail(
  ctx: HrContext,
  value: unknown
): Promise<WorkQuantityStatement> {
  const row = await statementRow(ctx, value),
    saved = JSON.parse(row.resultJson) as WorkQuantityPreview;
  const [names] = await readBatch<[Array<{ id: string; name: string }>]>([
    db()
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(
        sql`${user.id} in(select value from json_each(${JSON.stringify([row.createdBy, row.confirmedBy].filter(Boolean))}))`
      ),
  ]);
  let sourceCurrent = false;
  try {
    sourceCurrent =
      (
        await prepareQuantityPreview(ctx, {
          personId: row.personId,
          startOn: row.startOn,
          endOn: row.endOn,
          mode: statementMode(row),
        })
      ).preview.sourceFingerprint === row.sourceFingerprint;
  } catch (error) {
    if (
      !(error instanceof HrError) ||
      ![400, 403, 404, 409].includes(error.status)
    )
      throw error;
  }
  const manager = canManage(ctx),
    rates =
      manager ||
      (ctx.personId === row.personId && ctx.permissions.includes('self.read')),
    sourceReferences = await sourcePermissions(ctx, saved);
  let writable = true;
  if (manager && ['draft', 'confirmed'].includes(row.status))
    try {
      const protectedRows = [row];
      if (row.status === 'draft' && row.replacesId) {
        const replaced = await statementRow(ctx, row.replacesId);
        if (replaced.status !== 'confirmed')
          throw new HrError(
            'Quantity inputs or sources changed. Recalculate before continuing.',
            409
          );
        protectedRows.push(replaced);
      }
      await prepareQuantityPayrollProtection(
        ctx,
        row.personId,
        protectedRows.map((r) => ({
          id: r.id,
          startOn: r.startOn,
          endOn: r.endOn,
          preview: JSON.parse(r.resultJson),
          scopes: JSON.parse(r.scopeJson),
        }))
      );
    } catch (error) {
      if (!(error instanceof HrError) || error.status !== 409) throw error;
      writable = false;
    }
  // Recheck the entire frozen scope after fresh-source and permission reads; no partial-source projection.
  const latest = await statementRow(ctx, row.id);
  if (latest.version !== row.version)
    throw new HrError(
      'Quantity statement changed. Refresh and try again.',
      409
    );
  return {
    ...summary(row, saved.personName),
    sourceCurrent,
    createdByName: names.find((n) => n.id === row.createdBy)?.name ?? '',
    confirmedByName: row.confirmedBy
      ? (names.find((n) => n.id === row.confirmedBy)?.name ?? '')
      : null,
    replacesId: row.replacesId,
    replacedById: row.replacedById,
    reason: manager ? row.reason : null,
    preview: {
      ...saved,
      sourceCurrent,
      canCreate: false,
      sourceReferences,
      allowances: saved.allowances.map((a) =>
        rates ? a : { ...a, rate: null, rateVisibility: 'withheld' }
      ),
    },
    canConfirm:
      manager &&
      ctx.permissions.includes('work_quantities.confirm') &&
      ctx.personId !== row.personId &&
      row.status === 'draft' &&
      sourceCurrent &&
      writable,
    canCancel:
      manager &&
      ['draft', 'confirmed'].includes(row.status) &&
      (row.status === 'draft' || writable),
    canReplace: manager && row.status === 'confirmed' && writable,
    canReadCompleteSources: true,
    canReadRates: rates,
  };
}
export async function sourceList(ctx: HrContext, raw: Record<string, unknown>) {
  const row = await statementRow(ctx, raw.statementId),
    p = paging.parse(raw),
    saved = JSON.parse(row.resultJson) as WorkQuantityPreview,
    refs = await sourcePermissions(ctx, saved);
  await statementRow(ctx, row.id);
  return {
    ...p,
    total: refs.length,
    items: refs.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
  };
}
