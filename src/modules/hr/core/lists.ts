import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrAssignment,
  hrPerson,
  hrPersonTag,
  hrSite,
} from '@/config/db/hr-core-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HrContext, HrListPage } from '@/config/hr/types';

import {
  assertPermission,
  foremanAssignmentCondition,
  requirePerson,
  singaporeToday,
} from './context';
import { day as calendarDay } from './schemas';

/** Hard cap on a single list page; larger requests are clamped, never honoured. */
export const HR_LIST_MAX_LIMIT = 100;
export const HR_LIST_DEFAULT_LIMIT = 20;
/** The office workspace bundle keeps only the most recent timesheets; the list pages the rest. */
export const WORKSPACE_TIMESHEET_LIMIT = 200;

/**
 * Timesheet cap for the workspace bundle. The foreman day board builds the
 * roster of any chosen date from the bundle, so it keeps every row inside his
 * own assignment windows (already bounded in SQL by timesheetScope); a cap
 * would show older recorded days as unrecorded and invite duplicate entries.
 */
export function workspaceTimesheetLimit(ctx: HrContext): number | undefined {
  return ctx.role === 'foreman' ? undefined : WORKSPACE_TIMESHEET_LIMIT;
}

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .or(z.literal('').transform(() => undefined));
const id = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((v) => v || undefined);
const paging = {
  q: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .default(HR_LIST_DEFAULT_LIMIT)
    .transform((n) => Math.min(n, HR_LIST_MAX_LIMIT)),
};
const peopleQuery = z.object({
  ...paging,
  status: z
    .enum(['prospect', 'active', 'inactive', ''])
    .default('')
    .transform((v) => v || undefined),
  tagIds: z
    .string()
    .max(2000)
    .default('')
    .transform((v) =>
      [
        ...new Set(
          v
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        ),
      ].slice(0, 20)
    ),
});
const timesheetQuery = z
  .object({
    ...paging,
    status: z
      .enum(['draft', 'submitted', 'approved', 'rejected', 'void', ''])
      .default('')
      .transform((v) => v || undefined),
    from: day,
    to: day,
    personId: id,
    siteId: id,
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'The start date must not be after the end date.',
  });

/** Foreman and finance see only the minimal personnel fields. */
export function visiblePersonRow<T extends Record<string, unknown>>(
  ctx: HrContext,
  p: T
): T {
  return ctx.role === 'foreman' || ctx.role === 'finance'
    ? {
        ...p,
        passportNumber: null,
        passportExpiry: null,
        fin: null,
        wpNumber: '',
        dob: null,
        nationality: '',
        homeRegion: '',
        gender: '',
        phone: '',
        chineseName: '',
        profileEmail: '',
        homeCountryAddress: '',
        singaporeAddress: '',
        emergencyContactName: '',
        emergencyContactRelationship: '',
        emergencyContactPhone: '',
        fatherName: '',
        motherName: '',
        previousEmployer: '',
        shoeSize: '',
        detailsJson: '{}',
      }
    : p;
}

/** SQL scope of the people a context may list; role filtering stays in the query. */
export function personScope(
  ctx: HrContext,
  on = singaporeToday()
): SQL | undefined {
  const date = calendarDay.parse(on);
  if (ctx.role === 'foreman') {
    // Match the selected roster date; other callers retain today's scope.
    // The foreman's own linked employee record is also visible.
    const assigned = foremanAssignmentCondition(ctx, hrPerson.id, date);
    return ctx.personId
      ? sql`(${assigned} or ${hrPerson.id} = ${ctx.personId})`
      : assigned;
  }
  if (!ctx.permissions.includes('person.read'))
    return ctx.role === 'employee' && ctx.personId
      ? eq(hrPerson.id, ctx.personId)
      : sql`0`;
  return undefined;
}

/** SQL scope of the timesheets a context may list (foreman: own site assignments on that date). */
export function timesheetScope(ctx: HrContext): SQL | undefined {
  return ctx.role === 'foreman'
    ? sql`exists (select 1 from ${hrAssignment} where ${hrAssignment.companyId} = ${ctx.companyId} and ${hrAssignment.personId} = ${hrTimesheet.personId} and ${hrAssignment.siteId} = ${hrTimesheet.siteId} and ${hrAssignment.foremanUserId} = ${ctx.userId} and ${hrAssignment.startOn} <= ${hrTimesheet.date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${hrTimesheet.date}))`
    : undefined;
}

const contains = (column: unknown, term: string) =>
  sql`instr(lower(coalesce(${column}, '')), ${term}) > 0`;

export async function listPeople(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<HrListPage<typeof hrPerson.$inferSelect>> {
  assertPermission(ctx, 'person.read');
  const input = peopleQuery.parse(raw);
  const term = input.q.toLowerCase();
  const restricted = ctx.role === 'foreman' || ctx.role === 'finance';
  if (input.tagIds.length) assertPermission(ctx, 'tag.read');
  const where = and(
    eq(hrPerson.companyId, ctx.companyId),
    personScope(ctx),
    input.status ? eq(hrPerson.status, input.status) : undefined,
    term
      ? sql`(${sql.join(
          [
            contains(hrPerson.fullName, term),
            contains(hrPerson.personnelCode, term),
            contains(hrPerson.occupation, term),
            // Restricted roles cannot see identity numbers, so they cannot search by them either.
            ...(restricted
              ? []
              : [
                  contains(hrPerson.passportNumber, term),
                  contains(hrPerson.fin, term),
                  contains(hrPerson.wpNumber, term),
                ]),
          ],
          sql` or `
        )})`
      : undefined,
    ...input.tagIds.map(
      (tagId) =>
        sql`exists (select 1 from ${hrPersonTag} where ${hrPersonTag.companyId} = ${ctx.companyId} and ${hrPersonTag.personId} = ${hrPerson.id} and ${hrPersonTag.tagId} = ${tagId} and ${hrPersonTag.active} = 1)`
    )
  );
  const [count] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(hrPerson)
    .where(where);
  const rows: Array<typeof hrPerson.$inferSelect> = await db()
    .select()
    .from(hrPerson)
    .where(where)
    .orderBy(asc(sql`lower(${hrPerson.fullName})`), asc(hrPerson.id))
    .limit(input.limit)
    .offset((input.page - 1) * input.limit);
  return {
    items: rows.map((p) => visiblePersonRow(ctx, p)),
    total: Number(count?.n ?? 0),
    page: input.page,
    limit: input.limit,
  };
}

export async function listTimesheets(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<HrListPage<typeof hrTimesheet.$inferSelect>> {
  assertPermission(ctx, 'time.read');
  const input = timesheetQuery.parse(raw);
  if (input.personId) await requirePerson(ctx, input.personId);
  const term = input.q.toLowerCase();
  const where = and(
    eq(hrTimesheet.companyId, ctx.companyId),
    timesheetScope(ctx),
    input.status ? eq(hrTimesheet.status, input.status) : undefined,
    input.from ? sql`${hrTimesheet.date} >= ${input.from}` : undefined,
    input.to ? sql`${hrTimesheet.date} <= ${input.to}` : undefined,
    input.personId ? eq(hrTimesheet.personId, input.personId) : undefined,
    input.siteId ? eq(hrTimesheet.siteId, input.siteId) : undefined,
    term
      ? sql`(${contains(hrTimesheet.remark, term)} or ${contains(hrTimesheet.date, term)} or exists (select 1 from ${hrPerson} where ${hrPerson.companyId} = ${ctx.companyId} and ${hrPerson.id} = ${hrTimesheet.personId} and (${contains(hrPerson.fullName, term)} or ${contains(hrPerson.personnelCode, term)})) or exists (select 1 from ${hrSite} where ${hrSite.companyId} = ${ctx.companyId} and ${hrSite.id} = ${hrTimesheet.siteId} and ${contains(hrSite.name, term)}))`
      : undefined
  );
  const [count] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(hrTimesheet)
    .where(where);
  const items: Array<typeof hrTimesheet.$inferSelect> = await db()
    .select()
    .from(hrTimesheet)
    .where(where)
    .orderBy(
      desc(hrTimesheet.date),
      desc(hrTimesheet.createdAt),
      desc(hrTimesheet.id)
    )
    .limit(input.limit)
    .offset((input.page - 1) * input.limit);
  return {
    items,
    total: Number(count?.n ?? 0),
    page: input.page,
    limit: input.limit,
  };
}
