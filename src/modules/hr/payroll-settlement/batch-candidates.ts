import { noticeSessionGuard } from '@/server/hr/notice-session';
import { and, asc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, AtomicGuardError } from '@/core/db/atomic';
import { hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import { hrPayroll, hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { HrContext } from '@/config/hr/types';

import { permissionGuard } from '../core';
import { date, HrError, manager, paging } from './shared';

/** Advisory facts only. Never use this list as authorization to create payroll. */
export async function batchCandidates(
  ctx: HrContext,
  raw: Record<string, unknown>,
  sessionId?: string
) {
  await manager(ctx);
  if (
    !['admin', 'finance'].includes(ctx.role) ||
    !['person.read', 'employment.read', 'finance.read', 'time.read'].every(
      (p) => ctx.permissions.includes(p)
    )
  )
    throw new HrError('Permission denied', 403);
  const startOn = date.parse(raw.startOn),
    endOn = date.parse(raw.endOn);
  const span =
    Date.parse(`${endOn}T00:00:00Z`) - Date.parse(`${startOn}T00:00:00Z`);
  if (span < 0 || span > 30 * 86400000)
    throw new HrError('Invalid payroll date range.', 400);
  const { page, pageSize } = paging.parse(raw);
  const scope = eq(hrPerson.companyId, ctx.companyId);
  const [counts, rows] = await Promise.all([
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPerson)
      .where(scope),
    db()
      .select({
        id: hrPerson.id,
        name: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
        status: hrPerson.status,
        overlappingEmploymentCount: sql<number>`(select count(*) from ${hrEmployment} e where e.company_id=${ctx.companyId} and e.person_id=hr_person.id and e.start_on<=${endOn} and (e.end_on is null or e.end_on>=${startOn}))`,
        unknownEndedEmploymentCount: sql<number>`(select count(*) from ${hrEmployment} e where e.company_id=${ctx.companyId} and e.person_id=hr_person.id and e.status='ended' and e.end_on is null and e.start_on<=${endOn})`,
        overlappingPayrollCount: sql<number>`(select count(*) from ${hrPayroll} p left join ${hrPayrollWindow} w on w.id=p.window_id and w.company_id=p.company_id and w.person_id=p.person_id where p.company_id=${ctx.companyId} and p.person_id=hr_person.id and p.status<>'void' and p.adjustment_case_id is null and ((p.window_id is null and p.period between ${startOn.slice(0, 7)} and ${endOn.slice(0, 7)}) or (p.window_id is not null and (w.id is null or (w.start_on<=${endOn} and w.end_on>=${startOn})))))`,
        unapprovedTimesheetCount: sql<number>`(select count(*) from ${hrTimesheet} t where t.company_id=${ctx.companyId} and t.person_id=hr_person.id and t.date between ${startOn} and ${endOn} and t.status not in ('approved','void'))`,
      })
      .from(hrPerson)
      .where(scope)
      .orderBy(asc(hrPerson.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);
  await manager(ctx);
  try {
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
    ]);
  } catch (error) {
    if (error instanceof AtomicGuardError)
      throw new HrError('Record changed. Refresh and try again.', 409);
    throw error;
  }
  return {
    advisoryOnly: true as const,
    startOn,
    endOn,
    page,
    pageSize,
    total: Number(counts[0]?.n ?? 0),
    items: rows.map(
      (r: {
        id: string;
        name: string;
        personCode: string;
        status: string;
        overlappingEmploymentCount: number;
        unknownEndedEmploymentCount: number;
        overlappingPayrollCount: number;
        unapprovedTimesheetCount: number;
      }) => ({
        ...r,
        overlappingEmploymentCount: Number(r.overlappingEmploymentCount),
        unknownEndedEmploymentCount: Number(r.unknownEndedEmploymentCount),
        overlappingPayrollCount: Number(r.overlappingPayrollCount),
        unapprovedTimesheetCount: Number(r.unapprovedTimesheetCount),
      })
    ),
  };
}
