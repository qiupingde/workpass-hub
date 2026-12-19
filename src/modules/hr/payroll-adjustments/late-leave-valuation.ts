import type { HrContext } from '@/config/hr/types';

import { payrollPolicyDefinition } from '../payroll-settlement/policy-validation';
import type { ValuationAtom } from './math';
import { loadOriginal } from './original';
import { hash, HrError } from './shared';
import { prepareRevaluationLedger } from './valuation-ledger';

type Segment = { date: string; startMinute: number; endMinute: number };

/** Read-only, narrowly bounded preliminary valuation. It deliberately refuses
 * existing lineage, coverage overlaps, ambiguous historical rules and split
 * windows; it does not authorize or post a correction. */
export async function previewLateUnpaidValuation(
  ctx: HrContext,
  payrollId: string,
  requestId: string,
  segments: Segment[]
) {
  const o = await loadOriginal(ctx, payrollId);
  if (o.lineage)
    throw new HrError(
      'Earlier payroll corrections require a full source valuation.',
      409
    );
  if (!segments.length || segments.length > 31)
    throw new HrError('Leave segments are unavailable.', 409);
  const policies = o.source.state?.policies;
  const coverage = o.result.deductionCoverage;
  if (
    !Array.isArray(policies) ||
    !Array.isArray(coverage) ||
    !Array.isArray(o.source.state?.employment)
  )
    throw new HrError('Frozen payroll sources are incomplete.', 409);
  const frozen = policies.map((p: any) =>
    payrollPolicyDefinition.parse(JSON.parse(p.definition))
  );
  const atoms: ValuationAtom[] = [];
  for (const [index, s] of segments.entries()) {
    if (
      s.date < o.period.startOn ||
      s.date > o.period.endOn ||
      !Number.isInteger(s.startMinute) ||
      !Number.isInteger(s.endMinute) ||
      s.startMinute < 0 ||
      s.endMinute > 1440 ||
      s.endMinute <= s.startMinute
    )
      throw new HrError(
        'Leave segments do not fit the original payroll window.',
        409
      );
    if (
      !o.source.state.employment.some(
        (e: any) =>
          ['active', 'ended'].includes(e.status) &&
          (e.status !== 'ended' || !!e.endOn) &&
          e.startOn <= s.date &&
          (!e.endOn || e.endOn >= s.date)
      )
    )
      throw new HrError(
        'Frozen employment does not cover the leave date.',
        409
      );
    const matches = frozen
      .filter((p: any) => p.effectiveFrom <= s.date)
      .sort((a: any, b: any) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    if (
      !matches.length ||
      (matches[1] && matches[0]!.effectiveFrom === matches[1]!.effectiveFrom) ||
      (matches[0]?.effectiveUntil && matches[0].effectiveUntil < s.date)
    )
      throw new HrError(
        'Frozen payroll policy is ambiguous for this date.',
        409
      );
    const p = matches[0]!,
      d = p.deductions;
    if (
      d.kind !== 'explicit_coverage' ||
      !d.unpaidLeave.enabled ||
      !d.unpaidLeave.rate
    )
      throw new HrError(
        'Frozen payroll policy has no explicit unpaid leave rate.',
        409
      );
    const day = coverage.find((x: any) => x.date === s.date);
    if (
      day &&
      (!Array.isArray(day.slices) ||
        day.slices.some(
          (x: any) => x.startMinute < s.endMinute && x.endMinute > s.startMinute
        ))
    )
      throw new HrError(
        'Existing deduction coverage overlaps this leave.',
        409
      );
    if (
      segments.some(
        (x, otherIndex) =>
          otherIndex !== index &&
          x.date === s.date &&
          x.startMinute < s.endMinute &&
          x.endMinute > s.startMinute
      )
    )
      throw new HrError('Leave segments overlap.', 409);
    const lineId = hash({
      kind: 'late_unpaid_leave',
      payrollId,
      requestId,
      date: s.date,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
    });
    atoms.push({
      id: lineId,
      originalLineId: lineId,
      sourceKey: `leave:${requestId}:${s.date}:${s.startMinute}:${s.endMinute}`,
      date: s.date,
      category: 'unpaid_leave',
      group: '',
      label: 'unpaid_leave',
      type: 'deduction',
      unit: d.unit,
      quantity: {
        numerator: String(s.endMinute - s.startMinute),
        denominator: d.unit === 'hour' ? '60' : '1',
      },
      allocatedCents: 0,
      rate: d.unpaidLeave.rate,
      employeeExplanation: 'Unpaid leave source correction',
    });
  }
  const ledger = await prepareRevaluationLedger(ctx, o, [
    ...o.currentAtoms,
    ...atoms,
  ]);
  if (
    !Number.isSafeInteger(ledger.signed) ||
    Math.abs(ledger.signed) > 100_000_000
  )
    throw new HrError('Payroll correction exceeds the supported amount.', 422);
  const targetEarnedCents =
    o.payroll.grossCents - o.payroll.otherDeductionsCents + ledger.signed;
  if (targetEarnedCents < 0 || targetEarnedCents > 100_000_000)
    throw new HrError('Estimated payroll is outside supported bounds.', 409);
  // A preview is useful as a future posting basis only if its additions have
  // distinct identities and their rounded allocations reproduce the target.
  // Keep the old valuations unchanged; never treat an unsupported overlap or
  // an unexplained change to an original line as a valid correction.
  const originalLines = new Set(o.currentAtoms.map((a) => a.originalLineId));
  const originalIds = new Set(o.currentAtoms.map((a) => a.id));
  const addedIds = new Set<string>();
  for (const a of atoms) {
    if (
      originalIds.has(a.id) ||
      originalLines.has(a.originalLineId) ||
      addedIds.has(a.id) ||
      !Number.isSafeInteger(ledger.lineEffects.get(a.originalLineId))
    )
      throw new HrError('Leave valuation identities are invalid.', 409);
    addedIds.add(a.id);
  }
  for (const lineId of originalLines)
    if (ledger.lineEffects.get(lineId) !== 0)
      throw new HrError('An original payroll line unexpectedly changed.', 409);
  const targetAtoms = [
    ...o.currentAtoms,
    ...atoms.map((a) => ({
      ...a,
      allocatedCents: ledger.lineEffects.get(a.originalLineId)!,
    })),
  ];
  const targetLines = new Map<string, ValuationAtom>();
  for (const atom of targetAtoms) {
    const previous = targetLines.get(atom.originalLineId);
    if (
      previous &&
      (previous.type !== atom.type ||
        previous.allocatedCents !== atom.allocatedCents)
    )
      throw new HrError('Payroll line allocations are inconsistent.', 409);
    targetLines.set(atom.originalLineId, atom);
  }
  const reconstructedEarned = [...targetLines.values()].reduce(
    (sum, atom) =>
      sum + (atom.type === 'earning' ? 1 : -1) * atom.allocatedCents,
    0
  );
  if (reconstructedEarned !== targetEarnedCents)
    throw new HrError('Leave valuation does not reconcile to payroll.', 409);
  const targetNetCents = targetEarnedCents - o.payroll.allocatedCents;
  const netPaidCents = o.payroll.paidCents;
  return {
    signedDeltaCents: ledger.signed,
    currency: 'SGD' as const,
    targetEarnedCents,
    targetNetCents,
    netPaidCents,
    payableCents: Math.max(targetNetCents - netPaidCents, 0),
    recoverableCents: Math.max(netPaidCents - targetNetCents, 0),
    bankReservedCents: o.payroll.bankReservedCents,
    originalFingerprint: o.originalFingerprint,
    ledgerFingerprint: ledger.fingerprint,
    targetValuationFingerprint: hash(targetAtoms),
    guards: () => [...o.guards(), ...ledger.guards()],
    atoms,
    targetAtoms,
    original: o,
    ledger,
  };
}
