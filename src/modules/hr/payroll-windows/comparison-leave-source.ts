import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import {
  hrLeaveSourceMonthActive,
  hrLeaveSourceMonthAssignment,
  hrLeaveSourceMonthRevocation,
} from '@/config/db/hr-leave-source-month-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import type { HrContext } from '@/config/hr/types';

import { captureSettlement } from '../payroll-adjustments/financial';
import { loadOriginal } from '../payroll-adjustments/original';
import { setCondition } from '../payroll-settlement/shared';

/** One independently approved source with an explicitly assigned month. */
export async function verifiedComparisonLeaveSource(ctx: HrContext) {
  try {
    const sourceWhere = eq(hrLeaveSourcePosting.companyId, ctx.companyId);
    const sources = await db()
      .select()
      .from(hrLeaveSourcePosting)
      .where(sourceWhere)
      .limit(2);
    if (sources.length !== 1) return null;
    const p = sources[0];
    const activeWhere = and(
      eq(hrLeaveSourceMonthActive.companyId, ctx.companyId),
      eq(hrLeaveSourceMonthActive.postingId, p.id)
    )!;
    const active = await db()
      .select()
      .from(hrLeaveSourceMonthActive)
      .where(activeWhere);
    if (active.length !== 1) return null;
    const assignmentWhere = and(
      eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
      eq(hrLeaveSourceMonthAssignment.id, active[0].assignmentId),
      eq(hrLeaveSourceMonthAssignment.postingId, p.id),
      eq(hrLeaveSourceMonthAssignment.status, 'approved')
    )!;
    const assignments = await db()
      .select()
      .from(hrLeaveSourceMonthAssignment)
      .where(assignmentWhere);
    if (assignments.length !== 1) return null;
    const a = assignments[0];
    const revocationWhere = and(
      eq(hrLeaveSourceMonthRevocation.companyId, ctx.companyId),
      eq(hrLeaveSourceMonthRevocation.assignmentId, a.id),
      eq(hrLeaveSourceMonthRevocation.status, 'approved')
    )!;
    const revocations = await db()
      .select()
      .from(hrLeaveSourceMonthRevocation)
      .where(revocationWhere)
      .limit(1);
    if (revocations.length) return null;
    const [sourceCase] = await db()
      .select()
      .from(hrLeaveSourceCorrection)
      .where(
        and(
          eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
          eq(hrLeaveSourceCorrection.id, p.correctionId)
        )
      );
    if (
      !sourceCase ||
      !a.createdBy ||
      !a.reviewedBy ||
      a.reviewedBy === sourceCase.createdBy
    )
      return null;
    if (
      a.companyId !== p.companyId ||
      a.personId !== p.personId ||
      a.payrollId !== p.payrollId ||
      a.correctionId !== p.correctionId ||
      a.lineageId !== p.lineageId ||
      a.sourceFingerprint !== p.targetFingerprint ||
      a.createdBy === a.reviewedBy ||
      a.proposerPeriodConfirmed !== 1 ||
      a.reviewerPeriodConfirmed !== 1 ||
      p.signedDeltaCents >= 0
    )
      return null;
    const original = await loadOriginal(ctx, p.payrollId);
    if (
      original.period.kind !== 'regular_window' ||
      !original.period.windowId ||
      !original.lineage ||
      original.lineage.id !== p.lineageId ||
      original.lineage.personId !== p.personId ||
      original.lineage.version !== 1
    )
      return null;
    const settlement = await captureSettlement(ctx, original.lineage);
    const steps = [...original.guards(), ...settlement.guards()];
    if (
      steps.some((s: any) => !s || s.kind !== 'guard' || s.table !== hrCompany)
    )
      return null;
    const guards = steps.map((s: any) => s.require);
    guards.push(
      setCondition(hrLeaveSourcePosting, sourceWhere, sources, [
        'id',
        'companyId',
        'personId',
        'payrollId',
        'correctionId',
        'lineageId',
        'targetFingerprint',
        'signedDeltaCents',
        'beforeJson',
        'afterJson',
      ])
    );
    guards.push(
      setCondition(hrLeaveSourceMonthRevocation, revocationWhere, revocations, [
        'id',
        'assignmentId',
        'status',
        'version',
      ])
    );
    guards.push(
      setCondition(hrLeaveSourceMonthActive, activeWhere, active, [
        'postingId',
        'companyId',
        'assignmentId',
        'activatedAt',
      ])
    );
    guards.push(
      setCondition(hrLeaveSourceMonthAssignment, assignmentWhere, assignments, [
        'id',
        'companyId',
        'personId',
        'payrollId',
        'postingId',
        'correctionId',
        'lineageId',
        'sourceFingerprint',
        'postingMonth',
        'status',
        'version',
        'createdBy',
        'proposerPeriodConfirmed',
        'reviewerPeriodConfirmed',
        'reviewedBy',
        'reviewReason',
      ])
    );
    return {
      assignmentId: a.id,
      caseId: p.correctionId,
      originalPayrollId: p.payrollId,
      personId: p.personId,
      postingMonth: a.postingMonth,
      originalPeriod: original.period,
      netDelta: p.signedDeltaCents,
      guards,
    };
  } catch {
    return null;
  }
}
