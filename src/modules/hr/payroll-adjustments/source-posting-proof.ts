import type { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import type { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';

import type { ValuationAtom } from './math';
import { hash, HrError, INVALID, rateSchema, stable } from './shared';

/** Check a source posting against the frozen draft before allowing a lineage
 * to have more atoms than its original payroll. This proves provenance only;
 * the separate financial journal must still reconcile before any read/write. */
export function sourcePostingAtoms(input: {
  posting: typeof hrLeaveSourcePosting.$inferSelect;
  correction: typeof hrLeaveSourceCorrection.$inferSelect;
  baseline: ValuationAtom[];
  originalFingerprint: string;
  companyId: string;
  personId: string;
  payrollId: string;
  lineageId: string;
}): ValuationAtom[] {
  try {
    const { posting: p, correction: c } = input;
    if (
      p.companyId !== input.companyId ||
      c.companyId !== input.companyId ||
      p.personId !== input.personId ||
      c.personId !== input.personId ||
      p.payrollId !== input.payrollId ||
      p.lineageId !== input.lineageId ||
      p.correctionId !== c.id ||
      p.requestId !== c.requestId ||
      p.originalFingerprint !== input.originalFingerprint ||
      c.kind !== 'late_leave' ||
      c.createdBy === p.reviewerId ||
      !p.reviewerId ||
      p.approvedAt <= 0 ||
      p.lineageVersion !== 1
    )
      throw Error('identity');
    const snapshot = JSON.parse(c.snapshotJson);
    const target = JSON.parse(p.targetAtomsJson);
    if (
      hash(snapshot) !== c.sourceFingerprint ||
      snapshot.kind !== 'late_leave' ||
      snapshot.request?.id !== p.requestId ||
      snapshot.request?.personId !== input.personId ||
      snapshot.request?.status !== 'pending' ||
      snapshot.request?.leaveType !== 'unpaid' ||
      !Array.isArray(snapshot.payrolls) ||
      snapshot.payrolls.length !== 1 ||
      snapshot.payrolls[0]?.id !== p.payrollId ||
      !snapshot.estimate ||
      snapshot.estimate.originalFingerprint !== input.originalFingerprint ||
      snapshot.estimate.targetValuationFingerprint !== p.targetFingerprint ||
      snapshot.estimate.signedDeltaCents !== p.signedDeltaCents ||
      !Array.isArray(target) ||
      target.length <= input.baseline.length ||
      target.length > 10031 ||
      hash(target) !== p.targetFingerprint ||
      stable(target) !== stable(snapshot.estimate.targetAtoms)
    )
      throw Error('snapshot');
    const byId = new Map<string, ValuationAtom>();
    for (const a of target as ValuationAtom[]) {
      if (
        !a ||
        typeof a.id !== 'string' ||
        byId.has(a.id) ||
        !Number.isSafeInteger(a.allocatedCents) ||
        a.allocatedCents < 0 ||
        a.allocatedCents > 100000000 ||
        !['earning', 'deduction'].includes(a.type)
      )
        throw Error('atom');
      const { currency, ...rate } = a.rate as typeof a.rate & {
        currency?: string;
      };
      if (currency !== undefined && currency !== 'SGD') throw Error('currency');
      rateSchema.parse(rate);
      byId.set(a.id, a);
    }
    for (const original of input.baseline) {
      const atom = byId.get(original.id);
      if (!atom || stable(atom) !== stable(original))
        throw Error('original changed');
      byId.delete(original.id);
    }
    const segments = snapshot.estimate.segments;
    if (
      !Array.isArray(segments) ||
      segments.length !== byId.size ||
      !segments.length
    )
      throw Error('segments');
    for (const segment of segments) {
      const { date, startMinute, endMinute } = segment;
      if (
        typeof date !== 'string' ||
        !Number.isInteger(startMinute) ||
        !Number.isInteger(endMinute) ||
        startMinute < 0 ||
        endMinute > 1440 ||
        endMinute <= startMinute
      )
        throw Error('segment');
      const id = hash({
        kind: 'late_unpaid_leave',
        payrollId: p.payrollId,
        requestId: p.requestId,
        date,
        startMinute,
        endMinute,
      });
      const a = byId.get(id);
      if (
        !a ||
        a.originalLineId !== id ||
        a.type !== 'deduction' ||
        a.category !== 'unpaid_leave' ||
        a.date !== date ||
        a.sourceKey !==
          `leave:${p.requestId}:${date}:${startMinute}:${endMinute}`
      )
        throw Error('source');
      byId.delete(id);
    }
    if (byId.size) throw Error('unexpected source');
    const lineAmounts = (list: ValuationAtom[]) => {
      const lines = new Map<string, ValuationAtom>();
      for (const atom of list) {
        const previous = lines.get(atom.originalLineId);
        if (
          previous &&
          (previous.type !== atom.type ||
            previous.allocatedCents !== atom.allocatedCents)
        )
          throw Error('line');
        lines.set(atom.originalLineId, atom);
      }
      return [...lines.values()].reduce(
        (sum, atom) =>
          sum + (atom.type === 'earning' ? 1 : -1) * atom.allocatedCents,
        0
      );
    };
    if (
      lineAmounts(target) !==
        lineAmounts(input.baseline) + p.signedDeltaCents ||
      lineAmounts(target) !== snapshot.estimate.targetEarnedCents
    )
      throw Error('money');
    return target;
  } catch {
    throw new HrError(INVALID, 409);
  }
}
