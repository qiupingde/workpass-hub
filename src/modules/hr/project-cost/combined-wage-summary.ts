import { z } from 'zod';

import { atomic, type AtomicStep } from '@/core/db/atomic';
import type { HrContext } from '@/config/hr/types';

import {
  assertCurrentContext,
  assertPermission,
  HrError,
  permissionGuard,
} from '../core';
import { salarySummarySupport } from './salary-allocation';
import { readProjectFixedSalarySummary } from './salary-summary';
import { summaryPageSchema } from './summary-page';
import { readProjectTimeWageSummary } from './time-wage-summary';

/** Partial preview; callers must not describe this as total cost. */
export async function readProjectCombinedWageSummary(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'finance.read');
  assertPermission(fresh, 'time.read');
  assertPermission(fresh, 'organization.manage');
  try {
    return await readCombinedSummaryAuthorized(fresh, raw, sessionId);
  } catch (error) {
    await atomic(() => [
      permissionGuard(fresh),
      salarySummarySupport.sessionGuard(fresh, sessionId),
    ]);
    throw error;
  }
}

async function readCombinedSummaryAuthorized(
  fresh: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const guards: AtomicStep[] = [];
  const input = z
    .object({
      period: z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/),
      page: summaryPageSchema.optional(),
      coverage: z.literal('gross_v1').optional(),
      labels: z.literal('snapshot_v1').optional(),
    })
    .strict()
    .parse(raw);
  const coverage: { grossCents?: number } = {};
  const fixed = await readProjectFixedSalarySummary(
    fresh,
    {
      period: input.period,
      includeWindows: true,
      ...(input.page ? { page: input.page } : {}),
    },
    sessionId,
    guards,
    input.coverage ? coverage : undefined
  );
  const time = await readProjectTimeWageSummary(
    fresh,
    {
      period: input.period,
      ...(input.page ? { page: input.page } : {}),
      ...(input.labels ? { labels: input.labels } : {}),
    },
    sessionId,
    guards
  );
  if (
    fixed.approvedPayrollCount !== time.payrollCount ||
    fixed.outsideScopePayrollCount !== 0 ||
    JSON.stringify(fixed.page ?? null) !== JSON.stringify(time.page ?? null)
  )
    throw new HrError(
      'Payroll sources are not consistent for this combined preview.',
      409
    );
  const projects = new Map<
    string,
    {
      projectId: string;
      fixedCents: number;
      normalCents: number;
      overtimeCents: number;
      fixedLabels: (typeof fixed.projects)[number]['labels'];
      timeProjectCode: string | null;
      timeLabels: Array<{
        code: string;
        name: string;
        nameTranslations: Record<string, string>;
      }>;
    }
  >();
  for (const row of fixed.projects)
    projects.set(row.projectId, {
      projectId: row.projectId,
      fixedCents: row.amountCents,
      normalCents: 0,
      overtimeCents: 0,
      fixedLabels: row.labels,
      timeProjectCode: null,
      timeLabels: [],
    });
  for (const row of time.projects) {
    const project = projects.get(row.projectId) ?? {
      projectId: row.projectId,
      fixedCents: 0,
      normalCents: 0,
      overtimeCents: 0,
      fixedLabels: [],
      timeProjectCode: null,
      timeLabels: [],
    };
    project.normalCents = row.normalCents;
    project.overtimeCents = row.overtimeCents;
    project.timeProjectCode = row.projectCode;
    if (input.labels) {
      if (!('labels' in row) || !row.labels?.length)
        throw new HrError('Time wage project labels are inconsistent.', 409);
      project.timeLabels = row.labels;
    }
    projects.set(row.projectId, project);
  }
  // Neither source check on its own establishes that both amounts coexisted.
  await atomic(() => guards);
  const totalCents = fixed.fixedCents + time.normalCents + time.overtimeCents;
  const unallocatedCents =
    fixed.unallocatedCents +
    time.normalUnallocatedCents +
    time.overtimeUnallocatedCents;
  const assignedCents = [...projects.values()].reduce(
    (n, row) => n + row.fixedCents + row.normalCents + row.overtimeCents,
    0
  );
  if (
    ![totalCents, unallocatedCents, assignedCents].every(
      Number.isSafeInteger
    ) ||
    assignedCents + unallocatedCents !== totalCents
  )
    throw new HrError('Combined wage preview is inconsistent.', 409);
  const excludedGrossEarningsCents = (coverage.grossCents ?? 0) - totalCents;
  if (
    input.coverage &&
    (!Number.isSafeInteger(excludedGrossEarningsCents) ||
      excludedGrossEarningsCents < 0 ||
      coverage.grossCents === undefined)
  )
    throw new HrError(
      'Approved payroll earnings do not reconcile with the preview.',
      409
    );
  return {
    period: time.period,
    currency: 'SGD' as const,
    payrollCount: time.payrollCount,
    fixedCents: fixed.fixedCents,
    normalCents: time.normalCents,
    overtimeCents: time.overtimeCents,
    totalCents,
    assignedCents,
    unallocatedCents,
    fixedUnallocatedCents: fixed.unallocatedCents,
    normalUnallocatedCents: time.normalUnallocatedCents,
    overtimeUnallocatedCents: time.overtimeUnallocatedCents,
    projects: [...projects.values()]
      .map(({ timeLabels, ...project }) =>
        input.labels ? { ...project, timeLabels } : project
      )
      .sort((a, b) =>
        a.projectId < b.projectId ? -1 : a.projectId > b.projectId ? 1 : 0
      ),
    partial: true as const,
    ...(input.labels ? { labels: input.labels } : {}),
    unallocatedTie: time.unallocatedTie,
    ...(input.coverage
      ? {
          coverage: 'gross_v1' as const,
          approvedGrossCents: coverage.grossCents!,
          excludedGrossEarningsCents,
        }
      : {}),
    ...(time.page ? { page: time.page } : {}),
  };
}
