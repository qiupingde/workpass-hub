import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrAssignment,
  hrCompany,
  hrPerson,
  hrSite,
} from '@/config/db/hr-core-schema';
import { hrPayroll, hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import {
  assertPermission,
  getCompanies,
  getContext,
  HrError,
  singaporeToday,
} from './core/context';
import { faceConfiguration } from './face/provider';
import { current } from './leave-management/shared';
import { requireEmployeeFinancialV4 } from './payroll-adjustments/compatibility';
import { employeePayrollCondition } from './payroll-settlement/access';
import { requireV1PayrollCollection } from './payroll-windows/compatibility';
import {
  timesheetAssignmentCondition,
  timesheetReadCondition,
} from './time-access';

const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  search: z.string().trim().max(100).default(''),
});
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const personFields = {
  id: hrPerson.id,
  fullName: hrPerson.fullName,
  personnelCode: hrPerson.personnelCode,
  personCode: hrPerson.personnelCode,
  occupation: hrPerson.occupation,
  status: hrPerson.status,
};
type Params = Record<string, string | undefined>;
type MobileTimesheetRow = typeof hrTimesheet.$inferSelect & {
  personName: string;
  personnelCode: string | null;
  personCode: string | null;
  siteName: string;
  hasAssignment: number;
};

function ownPerson(ctx: HrContext) {
  if (!ctx.personId)
    throw new HrError('Your account is not linked to an employee profile', 403);
  return ctx.personId;
}
function requestedPerson(ctx: HrContext, id?: string) {
  if (ctx.role === 'employee') {
    const own = ownPerson(ctx);
    if (id && own !== id)
      throw new HrError(
        'You may only access your linked employee profile',
        403
      );
    return own;
  }
  return id ? z.string().min(1).max(100).parse(id) : undefined;
}
function monthBounds(month?: string) {
  const value = monthSchema.parse(month || singaporeToday().slice(0, 7));
  const [year, current] = value.split('-').map(Number);
  const next = `${current === 12 ? year + 1 : year}-${String(current === 12 ? 1 : current + 1).padStart(2, '0')}-01`;
  return { month: value, start: `${value}-01`, end: next };
}
function timeCondition(ctx: HrContext, params: Params) {
  const personId = requestedPerson(ctx, params.personId);
  if (ctx.role !== 'employee') assertPermission(ctx, 'time.read');
  const id =
    params.id === undefined
      ? undefined
      : z.string().min(1).max(100).parse(params.id);
  const range =
    id && params.month === undefined ? undefined : monthBounds(params.month);
  const status = params.status
    ? z
        .enum(['draft', 'submitted', 'approved', 'rejected', 'void'])
        .parse(params.status)
    : undefined;
  return and(
    timesheetReadCondition(ctx),
    id ? eq(hrTimesheet.id, id) : undefined,
    personId ? eq(hrTimesheet.personId, personId) : undefined,
    range
      ? sql`${hrTimesheet.date} >= ${range.start} and ${hrTimesheet.date} < ${range.end}`
      : undefined,
    status ? eq(hrTimesheet.status, status) : undefined
  )!;
}
async function count(table: any, condition: SQL) {
  const [row] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(table)
    .where(condition);
  return Number(row.total);
}

export async function mobileBootstrap(
  user: { id: string; name: string; email: string },
  companyId?: string
) {
  const companies: (typeof hrCompany.$inferSelect)[] = await getCompanies(
    user.id
  );
  const selected = companyId || companies[0]?.id;
  if (!selected)
    return {
      user,
      companies: [],
      company: null,
      membership: null,
      permissions: [],
      profile: null,
      capabilities: null,
      summary: null,
    };
  const ctx = await getContext(user.id, selected);
  const company = companies.find((item) => item.id === ctx.companyId)!;
  const [profile] = ctx.personId
    ? await db()
        .select(personFields)
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.companyId, ctx.companyId),
            eq(hrPerson.id, ctx.personId)
          )
        )
    : [];
  const canReadTime =
    ctx.role === 'employee'
      ? !!ctx.personId
      : ctx.permissions.includes('time.read');
  const [totals] = canReadTime
    ? await db()
        .select({
          timeCount: sql<number>`count(*)`,
          normalMinutes: sql<number>`coalesce(sum(case when ${hrTimesheet.status} <> 'void' then ${hrTimesheet.normalMinutes} else 0 end),0)`,
          otMinutes: sql<number>`coalesce(sum(case when ${hrTimesheet.status} <> 'void' then ${hrTimesheet.otMinutes} else 0 end),0)`,
          pendingTimesheets: sql<number>`coalesce(sum(case when ${hrTimesheet.status} = 'submitted' then 1 else 0 end),0)`,
        })
        .from(hrTimesheet)
        .where(timeCondition(ctx, {}))
    : [{ timeCount: 0, normalMinutes: 0, otMinutes: 0, pendingTimesheets: 0 }];
  await current(ctx);
  return {
    user,
    companies: companies.map(({ id, name }) => ({ id, name })),
    company: {
      id: company.id,
      name: company.name,
      timezone: company.timezone,
      currency: company.currency,
    },
    membership: {
      id: ctx.membershipId,
      role: ctx.role,
      personId: ctx.personId ?? null,
    },
    permissions: ctx.permissions,
    profile: profile ?? null,
    capabilities: {
      canRecordTime: ctx.permissions.includes('time.write'),
      canReviewTime: ctx.permissions.includes('time.approve'),
      canReadTime,
      canReadOwnOrganization:
        ctx.permissions.includes('self.read') && !!ctx.personId,
      canReadPeople:
        ctx.permissions.includes('person.read') || ctx.role === 'employee',
      canReadSites:
        ctx.permissions.includes('site.read') || ctx.role === 'employee',
      canReadOwnPayroll:
        ctx.permissions.includes('self.read') &&
        !!ctx.personId &&
        ctx.selfPayslipEnabled !== false,
      canReadPayroll:
        ctx.permissions.includes('finance.read') ||
        (ctx.permissions.includes('self.read') &&
          !!ctx.personId &&
          ctx.selfPayslipEnabled !== false),
      faceVerification: faceConfiguration().configured
        ? 'configured'
        : 'unavailable',
    },
    summary: {
      month: singaporeToday().slice(0, 7),
      ...Object.fromEntries(
        Object.entries(totals).map(([key, value]) => [key, Number(value)])
      ),
    },
  };
}

export async function mobilePeople(ctx: HrContext, params: Params) {
  const page = paging.parse(params);
  const date = z.iso.date().parse(params.date || singaporeToday());
  const personId = requestedPerson(ctx, params.personId);
  if (ctx.role !== 'employee') assertPermission(ctx, 'person.read');
  const assignment = sql`exists (select 1 from ${hrAssignment} where ${hrAssignment.companyId} = ${ctx.companyId} and ${hrAssignment.personId} = ${hrPerson.id} and ${hrAssignment.foremanUserId} = ${ctx.userId} and ${hrAssignment.startOn} <= ${date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${date}))`;
  const condition = and(
    eq(hrPerson.companyId, ctx.companyId),
    personId ? eq(hrPerson.id, personId) : undefined,
    ctx.role === 'foreman' ? assignment : undefined,
    page.search
      ? sql`(instr(lower(${hrPerson.fullName}), lower(${page.search})) > 0 or instr(lower(${hrPerson.personnelCode}), lower(${page.search})) > 0)`
      : undefined
  )!;
  const [rows, total] = await Promise.all([
    db()
      .select(personFields)
      .from(hrPerson)
      .where(condition)
      .orderBy(asc(hrPerson.fullName), asc(hrPerson.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    count(hrPerson, condition),
  ]);
  const assignments = rows.length
    ? await db()
        .select({
          personId: hrAssignment.personId,
          siteId: hrAssignment.siteId,
        })
        .from(hrAssignment)
        .where(
          and(
            eq(hrAssignment.companyId, ctx.companyId),
            inArray(
              hrAssignment.personId,
              rows.map((row: any) => row.id)
            ),
            sql`${hrAssignment.startOn} <= ${date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${date})`,
            ctx.role === 'foreman'
              ? eq(hrAssignment.foremanUserId, ctx.userId)
              : undefined
          )
        )
    : [];
  return {
    items: rows.map((row: any) => ({
      ...row,
      assignedSiteIds: [
        ...new Set(
          assignments
            .filter((a: any) => a.personId === row.id)
            .map((a: any) => a.siteId)
        ),
      ],
    })),
    total,
    page: page.page,
    pageSize: page.pageSize,
  };
}

export async function mobileSites(ctx: HrContext, params: Params) {
  const page = paging.parse(params);
  const date = z.iso.date().parse(params.date || singaporeToday());
  if (ctx.role !== 'employee') assertPermission(ctx, 'site.read');
  const personId = ctx.role === 'employee' ? ownPerson(ctx) : undefined;
  const condition = and(
    eq(hrSite.companyId, ctx.companyId),
    eq(hrSite.status, 'active'),
    ctx.role === 'foreman' || ctx.role === 'employee'
      ? sql`exists (select 1 from ${hrAssignment} where ${hrAssignment.companyId} = ${ctx.companyId} and ${hrAssignment.siteId} = ${hrSite.id} and ${hrAssignment.startOn} <= ${date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${date}) ${personId ? sql`and ${hrAssignment.personId} = ${personId}` : sql`and ${hrAssignment.foremanUserId} = ${ctx.userId}`})`
      : undefined,
    page.search
      ? sql`instr(lower(${hrSite.name}), lower(${page.search})) > 0`
      : undefined
  )!;
  const [items, total] = await Promise.all([
    db()
      .select({
        id: hrSite.id,
        name: hrSite.name,
        address: hrSite.address,
        status: hrSite.status,
      })
      .from(hrSite)
      .where(condition)
      .orderBy(asc(hrSite.name), asc(hrSite.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    count(hrSite, condition),
  ]);
  return { items, total, page: page.page, pageSize: page.pageSize };
}

export async function mobileTimesheets(ctx: HrContext, params: Params) {
  const page = paging.parse(params);
  const condition = timeCondition(ctx, params);
  const [items, total] = await Promise.all([
    db()
      .select({
        ...getTableColumns(hrTimesheet),
        personName: hrPerson.fullName,
        personnelCode: hrPerson.personnelCode,
        personCode: hrPerson.personnelCode,
        siteName: hrSite.name,
        hasAssignment: sql<number>`case when ${timesheetAssignmentCondition(ctx)} then 1 else 0 end`,
      })
      .from(hrTimesheet)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrTimesheet.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .innerJoin(
        hrSite,
        and(
          eq(hrSite.id, hrTimesheet.siteId),
          eq(hrSite.companyId, ctx.companyId)
        )
      )
      .where(condition)
      .orderBy(
        desc(hrTimesheet.date),
        desc(hrTimesheet.createdAt),
        desc(hrTimesheet.id)
      )
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    count(hrTimesheet, condition),
  ]);
  return {
    items: items.map(({ hasAssignment, ...item }: MobileTimesheetRow) => {
      const write = !!hasAssignment && ctx.permissions.includes('time.write');
      const approve =
        !!hasAssignment && ctx.permissions.includes('time.approve');
      return {
        ...item,
        canEdit: write && ['draft', 'rejected'].includes(item.status),
        canSubmit: write && item.status === 'draft',
        canApprove: approve && item.status === 'submitted',
        canReject: approve && item.status === 'submitted',
        canVoid:
          write &&
          (['draft', 'rejected'].includes(item.status) ||
            (approve && ['submitted', 'approved'].includes(item.status))),
      };
    }),
    total,
    page: page.page,
    pageSize: page.pageSize,
  };
}

export async function mobilePayrolls(ctx: HrContext, params: Params) {
  await current(ctx);
  const page = paging.parse(params);
  const scope = z
    .enum(['mine', 'management'])
    .parse(
      params.scope ??
        (ctx.permissions.includes('finance.read') ? 'management' : 'mine')
    );
  if (scope === 'management') assertPermission(ctx, 'finance.read');
  else {
    assertPermission(ctx, 'self.read');
    if (ctx.selfPayslipEnabled === false)
      throw new HrError('Permission denied', 403);
    if (!ctx.personId) throw new HrError('Permission denied', 403);
    if (params.personId && params.personId !== ctx.personId)
      throw new HrError(
        'You may only access your linked employee profile',
        403
      );
  }
  const personId =
    scope === 'mine'
      ? ctx.personId!
      : params.personId
        ? z.string().min(1).max(100).parse(params.personId)
        : undefined;
  if (scope === 'mine') requireEmployeeFinancialV4(scope, undefined);
  const id =
    params.id === undefined
      ? undefined
      : z.string().min(1).max(100).parse(params.id);
  const month =
    id && params.month === undefined
      ? undefined
      : monthBounds(params.month).month;
  const condition = and(
    scope === 'mine'
      ? employeePayrollCondition(ctx)
      : and(
          eq(hrPayroll.companyId, ctx.companyId),
          eq(hrPayroll.status, 'approved')
        ),
    id ? eq(hrPayroll.id, id) : undefined,
    month ? eq(hrPayroll.period, month) : undefined,
    personId ? eq(hrPayroll.personId, personId) : undefined
  )!;
  await requireV1PayrollCollection(ctx, condition);
  const [rows, total] = await Promise.all([
    db()
      .select({
        id: hrPayroll.id,
        companyId: hrPayroll.companyId,
        mode: hrPayroll.mode,
        version: hrPayroll.version,
        personId: hrPayroll.personId,
        period: hrPayroll.period,
        status: hrPayroll.status,
        grossCents: hrPayroll.grossCents,
        otherDeductionsCents: hrPayroll.otherDeductionsCents,
        allocatedCents: hrPayroll.allocatedCents,
        paidCents: hrPayroll.paidCents,
        bankReservedCents: hrPayroll.bankReservedCents,
        currency: hrPayroll.currency,
        snapshotJson: hrPayroll.snapshotJson,
        personName: hrPerson.fullName,
        personnelCode: hrPerson.personnelCode,
        personCode: hrPerson.personnelCode,
        updatedAt: hrPayroll.updatedAt,
      })
      .from(hrPayroll)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrPayroll.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(condition)
      .orderBy(desc(hrPayroll.period), desc(hrPayroll.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    count(hrPayroll, condition),
  ]);
  if (scope === 'mine') {
    const captured = JSON.stringify(
      rows.map((row: { id: string; version: number }) => ({
        id: row.id,
        version: row.version,
      }))
    );
    const [stillVisible, currentTotal] = await Promise.all([
      count(
        hrPayroll,
        and(
          condition,
          sql`exists(select 1 from json_each(${captured}) r where json_extract(r.value,'$.id')=${hrPayroll.id} and json_extract(r.value,'$.version')=${hrPayroll.version})`
        )!
      ),
      count(hrPayroll, condition),
    ]);
    if (stillVisible !== rows.length || currentTotal !== total)
      throw new HrError(
        'Payroll visibility or payment state changed. Refresh before reading.',
        409
      );
  }
  await requireV1PayrollCollection(ctx, condition);
  await current(ctx);
  return {
    items: rows.map(({ snapshotJson, companyId, ...row }: any) => {
      const snapshot = snapshotJson ? JSON.parse(snapshotJson) : null;
      const money = z.number().int().min(0).max(100_000_000);
      const frozenSchema = z.object({
        payrollId: z.string(),
        company: z.object({ id: z.string() }),
        person: z.object({
          id: z.string(),
          fullName: z.string(),
          personnelCode: z.string().optional(),
        }),
        period: z.string(),
        currency: z.literal('SGD'),
        grossCents: money,
        otherDeductionsCents: money,
        allocatedCents: money,
        netCents: money,
      });
      const frozen =
        row.mode === 'source'
          ? frozenSchema.parse(snapshot)
          : frozenSchema.partial().parse(snapshot ?? {});
      if (
        (frozen.payrollId && frozen.payrollId !== row.id) ||
        (frozen.person && frozen.person.id !== row.personId) ||
        (frozen.company && frozen.company.id !== companyId)
      )
        throw new HrError('Payroll snapshot does not match settlement.', 409);
      const grossCents = frozen.grossCents ?? row.grossCents,
        otherDeductionsCents =
          frozen.otherDeductionsCents ?? row.otherDeductionsCents,
        allocatedCents = frozen.allocatedCents ?? row.allocatedCents,
        netCents =
          frozen.netCents ?? grossCents - otherDeductionsCents - allocatedCents;
      if (netCents !== grossCents - otherDeductionsCents - allocatedCents)
        throw new HrError('Payroll snapshot totals are inconsistent.', 409);
      return {
        ...row,
        period: frozen.period ?? row.period,
        currency: frozen.currency ?? row.currency,
        personName: frozen.person?.fullName ?? row.personName,
        personnelCode: frozen.person?.personnelCode ?? row.personnelCode,
        personCode: frozen.person?.personnelCode ?? row.personCode,
        grossCents,
        otherDeductionsCents,
        allocatedCents,
        netCents,
        unpaidCents:
          row.status === 'approved' ? Math.max(0, netCents - row.paidCents) : 0,
      };
    }),
    total,
    page: page.page,
    pageSize: page.pageSize,
  };
}
