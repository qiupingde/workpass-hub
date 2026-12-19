import type {
  PayrollAdjustmentIntent,
  PayrollAdjustmentLine,
  PayrollAdjustmentOriginal,
  PayrollAdjustmentPreview,
  PayrollAdjustmentSettlement,
} from '@/config/hr/payroll-adjustments';
import type { HrContext } from '@/config/hr/types';

import { pageOf } from '../payroll-settlement/sources';
import { captureSettlement, settlementDto } from './financial';
import {
  add,
  exact,
  parseExact,
  rateIdentity,
  serialize,
  type ValuationAtom,
} from './math';
import { loadOriginal, type Original } from './original';
import { effect, hash, HrError, intentSchema, manager, stable } from './shared';
import { prepareRevaluationLedger } from './valuation-ledger';

export function originalDto(
  o: Original,
  s: Awaited<ReturnType<typeof captureSettlement>> | null,
  ctx: HrContext
): PayrollAdjustmentOriginal {
  const frozenPerson = o.snapshot.person as {
    fullName: string;
    personnelCode: string;
  };
  const currentSettlement: PayrollAdjustmentSettlement = s
    ? settlementDto(s, ctx)
    : {
        availability: 'available',
        observedAt: Date.now(),
        earnedCents: o.payroll.grossCents - o.payroll.otherDeductionsCents,
        settledAdvanceCents: o.payroll.allocatedCents,
        targetNetCents:
          o.payroll.grossCents -
          o.payroll.otherDeductionsCents -
          o.payroll.allocatedCents,
        paidCents: o.payroll.paidCents,
        returnedCents: 0,
        netCashCents: o.payroll.paidCents,
        payableCents:
          o.payroll.grossCents -
          o.payroll.otherDeductionsCents -
          o.payroll.allocatedCents -
          o.payroll.paidCents,
        bankReservedCents: o.payroll.bankReservedCents,
        availableToPayCents:
          o.payroll.grossCents -
          o.payroll.otherDeductionsCents -
          o.payroll.allocatedCents -
          o.payroll.paidCents -
          o.payroll.bankReservedCents,
        recoverableCents: 0,
        version: 0,
        canRecordReturn: false,
      };
  return {
    id: o.payroll.id,
    version: o.payroll.version,
    person: {
      id: o.payroll.personId,
      name: frozenPerson.fullName,
      personCode: frozenPerson.personnelCode,
      status: 'approved_snapshot',
    },
    period: o.period,
    currency: 'SGD',
    frozenGrossCents: o.payroll.grossCents,
    frozenDeductionsCents: o.payroll.otherDeductionsCents,
    frozenAdvanceCents: o.payroll.allocatedCents,
    frozenNetCents:
      o.payroll.grossCents -
      o.payroll.otherDeductionsCents -
      o.payroll.allocatedCents,
    sourceFingerprint: o.originalFingerprint,
    lineageVersion: o.lineage?.version ?? 0,
    currentSettlement,
    canRevalue:
      ctx.permissions.includes('payroll.write') &&
      !currentSettlement.bankReservedCents,
    blockerCodes: currentSettlement.bankReservedCents
      ? ['payroll_adjustment_bank_reserved']
      : [],
  };
}
export function valuationLines(
  o: Original,
  atoms: ValuationAtom[],
  effects = new Map<string, number>()
): PayrollAdjustmentLine[] {
  return o.lines.map((row) => {
    const old = o.currentAtoms.filter((a) => a.originalLineId === row.id),
      current = atoms.filter((a) => a.originalLineId === row.id),
      sample = current[0]!;
    const segments = new Map<
      string,
      {
        actualDates: string[];
        quantity: ReturnType<typeof exact>;
        rate: ValuationAtom['rate'];
      }
    >();
    for (const a of current) {
      const key = hash(rateIdentity(a.rate)),
        s = segments.get(key) ?? {
          actualDates: [],
          quantity: exact(0n, 1n),
          rate: a.rate,
        };
      s.actualDates.push(a.date);
      s.quantity = add(s.quantity, parseExact(a.quantity));
      segments.set(key, s);
    }
    const rateSegments = [...segments.values()]
      .map((s) => ({
        actualDates: [...new Set(s.actualDates)].sort(),
        quantity: serialize(s.quantity),
        rate: s.rate,
      }))
      .sort((a, b) => a.actualDates[0]!.localeCompare(b.actualDates[0]!));
    return {
      id: row.id,
      originalLineId: row.id,
      label: sample.label,
      type: sample.type,
      category: sample.category,
      actualDates: [...new Set(current.map((a) => a.date))].sort(),
      quantity: serialize(
        current.reduce((n, a) => add(n, parseExact(a.quantity)), exact(0n, 1n))
      ),
      unit: sample.unit,
      rate: rateSegments.length === 1 ? rateSegments[0]!.rate : null,
      rateSegments,
      effect: effect(
        (effects.get(row.id) ?? 0) * (sample.type === 'earning' ? 1 : -1)
      ),
      beforeCents: old[0]!.allocatedCents,
      targetCents: sample.allocatedCents,
      employeeExplanation: [
        ...new Set(current.map((a) => a.employeeExplanation)),
      ].join('\n'),
      sourceCount: new Set(current.map((a) => a.sourceKey)).size,
    };
  });
}
export async function prepareAdjustment(ctx: HrContext, value: unknown) {
  const intent = intentSchema.parse(value),
    original = await loadOriginal(ctx, intent.originalPayrollId),
    settlement = original.lineage
      ? await captureSettlement(ctx, original.lineage)
      : null;
  for (const c of intent.rateChanges) {
    if (
      c.effectiveFrom < original.period.startOn ||
      c.effectiveUntil > original.period.endOn ||
      !original.atoms.some(
        (a) =>
          a.originalLineId === c.originalLineId &&
          a.date >= c.effectiveFrom &&
          a.date <= c.effectiveUntil
      )
    )
      throw new HrError(
        'A rate change must select frozen source dates in its original line.',
        409
      );
  }
  const targetAtoms = original.currentAtoms.map((a) => {
    const c = intent.rateChanges.find(
      (c) =>
        c.originalLineId === a.originalLineId &&
        a.date >= c.effectiveFrom &&
        a.date <= c.effectiveUntil
    );
    return c
      ? { ...a, rate: c.rate, employeeExplanation: c.employeeExplanation }
      : { ...a };
  });
  const ledger = await prepareRevaluationLedger(ctx, original, targetAtoms);
  for (const a of targetAtoms)
    a.allocatedCents += ledger.lineEffects.get(a.originalLineId) ?? 0;
  const beforeEarnedCents =
      original.lineage?.earnedCents ??
      original.payroll.grossCents - original.payroll.otherDeductionsCents,
    targetEarnedCents = beforeEarnedCents + ledger.signed;
  if (
    targetEarnedCents < 0 ||
    targetEarnedCents > 100000000 ||
    targetAtoms.some((a) => Math.abs(a.allocatedCents) > 100000000)
  )
    throw new HrError(
      'Revalued earnings are outside the supported range.',
      422
    );
  const initial = originalDto(original, settlement, ctx),
    p = initial.currentSettlement.payableCents!,
    r = initial.currentSettlement.recoverableCents!,
    delta = ledger.signed;
  const payableCreatedCents = delta > 0 ? Math.max(0, delta - r) : 0,
    payableReleasedCents = delta < 0 ? Math.min(-delta, p) : 0,
    recoveryCreatedCents = delta < 0 ? Math.max(0, -delta - p) : 0,
    recoveryReleasedCents = delta > 0 ? Math.min(delta, r) : 0;
  if (
    payableCreatedCents > 100000000 ||
    ((settlement?.obligations.length ?? 1) >= 250 && payableCreatedCents > 0)
  )
    throw new HrError('Payroll correction capacity exceeded.', 422);
  const sourceFingerprint = hash({
      original: original.originalFingerprint,
      originalVersion: original.payroll.version,
      lineage: original.lineage ?? null,
      settlement: settlement?.point ?? {
        paid: original.payroll.paidCents,
        reserved: original.payroll.bankReservedCents,
      },
      ledger: ledger.fingerprint,
    }),
    intentFingerprint = hash(intent);
  const lines = valuationLines(original, targetAtoms, ledger.lineEffects),
    blockerCodes = initial.currentSettlement.bankReservedCents
      ? ['payroll_adjustment_bank_reserved']
      : [];
  const all = {
    representation: 'payroll_adjustments_v3' as const,
    status: blockerCodes.length ? ('blocked' as const) : ('ready' as const),
    original: initial,
    intent,
    sourceFingerprint,
    intentFingerprint,
    effect: effect(delta),
    beforeEarnedCents,
    targetEarnedCents,
    targetNetCents: targetEarnedCents - original.payroll.allocatedCents,
    payableCreatedCents,
    payableReleasedCents,
    recoveryCreatedCents,
    recoveryReleasedCents,
    lines,
    sources: original.sourceRows,
    blockerCodes,
    canCreate:
      ctx.permissions.includes('payroll.write') && !blockerCodes.length,
  };
  return {
    intent,
    original,
    settlement,
    ledger,
    targetAtoms,
    all,
    sourceFingerprint,
    intentFingerprint,
    guards: () => [
      ...original.guards(),
      ...(settlement?.guards() ?? []),
      ...ledger.guards(),
    ],
    preview: (
      linePage = 1,
      sourcePage = 1,
      pageSize = 20
    ): PayrollAdjustmentPreview => ({
      ...all,
      lines: pageOf(lines, linePage, pageSize),
      sources: pageOf(all.sources, sourcePage, pageSize),
    }),
  };
}
export type PreparedAdjustment = Awaited<ReturnType<typeof prepareAdjustment>>;
