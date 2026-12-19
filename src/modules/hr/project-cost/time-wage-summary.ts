import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import {
  assertCurrentContext,
  assertPermission,
  HrError,
  permissionGuard,
} from '../core';
import { readCanonicalTimeReadiness } from './canonical-time-readiness';
import { salarySummarySupport } from './salary-allocation';
import {
  summaryPageGuard,
  summaryPageRange,
  summaryPageResult,
  summaryPageSchema,
} from './summary-page';

/** Bounded, partial time-wage preview. Never a complete payroll cost report. */
export async function readProjectTimeWageSummary(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string,
  reportGuards?: AtomicStep[]
) {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'finance.read');
  assertPermission(fresh, 'time.read');
  assertPermission(fresh, 'organization.manage');
  try {
    return await readTimeSummaryAuthorized(fresh, raw, sessionId, reportGuards);
  } catch (error) {
    // Even a capacity or source-integrity error can reveal company data.
    // Recheck the same authority used for a successful result before returning it.
    await atomic(() => [
      permissionGuard(fresh),
      salarySummarySupport.sessionGuard(fresh, sessionId),
    ]);
    throw error;
  }
}

async function readTimeSummaryAuthorized(
  fresh: HrContext,
  raw: unknown,
  sessionId?: string,
  reportGuards?: AtomicStep[]
) {
  const { period, page, labels } = z
    .object({
      period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
      page: summaryPageSchema.optional(),
      labels: z.literal('snapshot_v1').optional(),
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
    .select({ id: hrPayroll.id, currency: hrPayroll.currency })
    .from(hrPayroll)
    .where(range)
    .orderBy(hrPayroll.id)
    .limit(page ? page.limit + 1 : 21);
  const fetchedIds = fetched.map((p: { id: string }) => p.id);
  const pageInfo = page ? summaryPageResult(page, fetchedIds) : undefined;
  const payrolls = page ? fetched.slice(0, page.limit) : fetched;
  if (payrolls.length > 20)
    throw new HrError('Too many approved payrolls for time wage preview.', 409);
  const guards: AtomicStep[] = [];
  const projects = new Map<
    string,
    {
      projectId: string;
      projectCode: string;
      normalCents: number;
      overtimeCents: number;
      labels: Array<{
        code: string;
        name: string;
        nameTranslations: Record<string, string>;
      }>;
    }
  >();
  let normalCents = 0,
    overtimeCents = 0,
    normalUnallocatedCents = 0,
    overtimeUnallocatedCents = 0,
    lineCount = 0;
  for (const payroll of payrolls) {
    if (payroll.currency !== 'SGD')
      throw new HrError('Only SGD payroll is supported.', 409);
    const hint: { noOvertime?: boolean } = {};
    for (const basis of ['normal', 'overtime'] as const) {
      if (basis === 'overtime' && hint.noOvertime) continue;
      const preview = await readCanonicalTimeReadiness(
        fresh,
        { payrollId: payroll.id },
        sessionId,
        'first',
        true,
        basis,
        labels === 'snapshot_v1',
        guards,
        basis === 'normal' ? hint : undefined
      );
      for (const line of preview.lines) {
        const wage = line.wage;
        if (!wage?.available)
          throw new HrError(
            'Time wage source is unavailable; preview cannot be calculated.',
            409
          );
        lineCount++;
        if (basis === 'normal') {
          normalCents += wage.frozenCents;
          normalUnallocatedCents += wage.unallocatedCents;
        } else {
          overtimeCents += wage.frozenCents;
          overtimeUnallocatedCents += wage.unallocatedCents;
        }
        for (const part of wage.projects) {
          const project = projects.get(part.projectId) ?? {
            projectId: part.projectId,
            projectCode: part.projectCode,
            normalCents: 0,
            overtimeCents: 0,
            labels: [],
          };
          if (
            project.projectCode !== part.projectCode ||
            [...projects.values()].some(
              (p) =>
                p.projectId !== part.projectId &&
                p.projectCode === part.projectCode
            )
          )
            throw new HrError('Project codes are inconsistent.', 409);
          if (basis === 'normal') project.normalCents += part.amountCents;
          else project.overtimeCents += part.amountCents;
          if (labels) {
            const hierarchy = line.hierarchy?.find(
              (p) => p.projectId === part.projectId
            );
            if (
              !hierarchy ||
              hierarchy.projectCode !== part.projectCode ||
              !hierarchy.labels.length
            )
              throw new HrError(
                'Time wage project labels are inconsistent.',
                409
              );
            const seen = new Set(
              project.labels.map((label) => JSON.stringify(label))
            );
            for (const label of hierarchy.labels) {
              const item = {
                code: label.code,
                name: label.name,
                nameTranslations: label.nameTranslations,
              };
              const key = JSON.stringify(item);
              if (!seen.has(key)) {
                project.labels.push(item);
                seen.add(key);
              }
            }
            if (project.labels.length > 200)
              throw new HrError('Too many project label snapshots.', 409);
          }
          projects.set(part.projectId, project);
        }
      }
    }
  }
  const ids = JSON.stringify(payrolls.map((p: { id: string }) => p.id));
  const selectionGuard = page
    ? summaryPageGuard(range, fetchedIds, page.limit)
    : sql`(select count(*) from ${hrPayroll} where ${range})=${payrolls.length}`;
  const setGuard = sql`${selectionGuard}
    and not exists(select 1 from json_each(${ids}) j where not exists(select 1 from ${hrPayroll} p where p.company_id=${fresh.companyId} and p.period=${period} and p.status='approved' and p.id=j.value))`;
  const summaryGuards: AtomicStep[] = [
    permissionGuard(fresh),
    salarySummarySupport.sessionGuard(fresh, sessionId),
    salarySummarySupport.stateGuard(fresh, setGuard),
    ...guards,
  ];
  await atomic(() => summaryGuards);
  reportGuards?.push(...summaryGuards);
  const rows = [...projects.values()].sort((a, b) =>
    a.projectCode < b.projectCode ? -1 : a.projectCode > b.projectCode ? 1 : 0
  );
  const assignedNormal = rows.reduce((n, p) => n + p.normalCents, 0);
  const assignedOvertime = rows.reduce((n, p) => n + p.overtimeCents, 0);
  if (
    ![
      normalCents,
      overtimeCents,
      normalUnallocatedCents,
      overtimeUnallocatedCents,
      assignedNormal,
      assignedOvertime,
    ].every(Number.isSafeInteger) ||
    assignedNormal + normalUnallocatedCents !== normalCents ||
    assignedOvertime + overtimeUnallocatedCents !== overtimeCents
  )
    throw new HrError('Time wage summary is inconsistent.', 409);
  return {
    period,
    currency: 'SGD' as const,
    payrollCount: payrolls.length,
    lineCount,
    normalCents,
    overtimeCents,
    normalUnallocatedCents,
    overtimeUnallocatedCents,
    projects: rows.map(({ labels: snapshots, ...row }) =>
      labels ? { ...row, labels: snapshots } : row
    ),
    partial: true as const,
    ...(labels ? { labels } : {}),
    unallocatedTie: 'first' as const,
    ...(pageInfo ? { page: pageInfo } : {}),
  };
}
