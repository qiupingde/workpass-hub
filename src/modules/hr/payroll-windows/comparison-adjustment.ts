import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
  hrPayrollObligationEvent,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';

import { captureSettlement } from '../payroll-adjustments/financial';
import { loadOriginal } from '../payroll-adjustments/original';
import { caseCalculation, signedEffect } from '../payroll-adjustments/shared';
import { setCondition } from '../payroll-settlement/shared';

/** Restricted proof: a single approved rate revaluation with a complete version-one lineage. */
export async function verifiedComparisonAdjustment(
  ctx: HrContext,
  c: typeof hrPayrollAdjustment.$inferSelect
) {
  if (!c.lineageId || c.status !== 'approved') return null;
  try {
    const calc = await caseCalculation(ctx, c),
      original = await loadOriginal(ctx, c.originalPayrollId);
    if (original.period.kind !== 'regular_window' || !original.period.windowId)
      return null;
    if (
      !original.lineage ||
      original.lineage.id !== c.lineageId ||
      original.lineage.personId !== c.personId ||
      original.lineage.version !== 1
    )
      return null;
    const settlement = await captureSettlement(ctx, original.lineage);
    const eventWhere = and(
      eq(hrPayrollObligationEvent.companyId, ctx.companyId),
      eq(hrPayrollObligationEvent.lineageId, c.lineageId)
    )!;
    const events = await db()
      .select()
      .from(hrPayrollObligationEvent)
      .where(eventWhere);
    if (
      events.length !== 1 ||
      events[0].kind !== 'revaluation' ||
      events[0].referenceId !== c.id ||
      events[0].personId !== c.personId ||
      events[0].lineageVersion !== 1
    )
      return null;
    const point = z
      .object({
        earnedCents: z.number().int(),
        settledAdvanceCents: z.number().int(),
        targetNetCents: z.number().int(),
      })
      .passthrough();
    const before = point.parse(JSON.parse(events[0].beforeJson)),
      after = point.parse(JSON.parse(events[0].afterJson));
    if (
      before.earnedCents !== calc.saved.beforeEarnedCents ||
      after.earnedCents !== calc.saved.targetEarnedCents ||
      before.settledAdvanceCents !== after.settledAdvanceCents ||
      after.targetNetCents - before.targetNetCents !==
        signedEffect(calc.saved.effect)
    )
      return null;
    const steps = [...original.guards(), ...settlement.guards()];
    if (
      steps.some((s: any) => !s || s.kind !== 'guard' || s.table !== hrCompany)
    )
      return null;
    const calcWhere = and(
      eq(hrPayrollAdjustmentCalculation.companyId, ctx.companyId),
      eq(hrPayrollAdjustmentCalculation.id, calc.id),
      eq(hrPayrollAdjustmentCalculation.caseId, c.id)
    )!;
    const guards = steps.map((s: any) => s.require);
    guards.push(
      setCondition(
        hrPayrollAdjustmentCalculation,
        calcWhere,
        [calc],
        [
          'id',
          'companyId',
          'personId',
          'caseId',
          'revision',
          'sourceFingerprint',
          'intentFingerprint',
          'inputJson',
          'resultJson',
          'valuationJson',
        ]
      )
    );
    return {
      caseId: c.id,
      originalPayrollId: c.originalPayrollId,
      personId: c.personId,
      postingMonth: c.postingMonth,
      originalPeriod: original.period,
      lines: calc.saved.lines,
      netDelta: signedEffect(calc.saved.effect),
      guards,
    };
  } catch {
    return null;
  }
}
