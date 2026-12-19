import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrPayrollValuationEvent } from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollComponentAllocation,
  hrPayrollMonthComponent,
} from '@/config/db/hr-payroll-window-schema';
import type {
  PayrollExactFraction,
  PayrollRounding,
} from '@/config/hr/payroll-calculation';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  add,
  exact,
  groupAtoms,
  parseExact,
  rounded,
  serialize,
  subtract,
  type ValuationAtom,
} from './math';
import type { Original } from './original';
import {
  boundedJson,
  hash,
  HrError,
  INVALID,
  payrollGuard,
  setCondition,
  stable,
} from './shared';

export type ValuationHead = typeof hrPayrollMonthComponent.$inferSelect;
export const valuationHeadFields = [
  'id',
  'version',
  'exactNumerator',
  'exactDenominator',
  'allocatedCents',
  'lastActiveAllocationId',
  'lastValuationEventId',
  'currency',
  'rounding',
];
export interface ValuationPoint {
  exactMinorUnits: PayrollExactFraction;
  roundedCents: number;
}
export function headPoint(h: ValuationHead): ValuationPoint {
  return {
    exactMinorUnits: {
      numerator: h.exactNumerator,
      denominator: h.exactDenominator,
    },
    roundedCents: h.allocatedCents,
  };
}
/** The caller owns the head CAS and exact state update; this writes a common immutable event. */
export function valuationEventSteps(
  q: ReturnType<typeof db>,
  ctx: HrContext,
  input: {
    id: string;
    headId: string;
    personId: string;
    payrollId: string;
    version: number;
    kind: 'allocation' | 'reversal' | 'revaluation' | 'source_month_anchor';
    before: ValuationPoint;
    after: ValuationPoint;
    predecessorId: string | null;
    legacyAllocationId: string | null;
    caseId: string | null;
    rounding: PayrollRounding;
    basisIds?: string[];
    sourceCorrectionId?: string;
  }
): AtomicStep[] {
  if (
    rounded(parseExact(input.before.exactMinorUnits), input.rounding) !==
      input.before.roundedCents ||
    rounded(parseExact(input.after.exactMinorUnits), input.rounding) !==
      input.after.roundedCents
  )
    throw new HrError(INVALID, 409);
  return [
    q.insert(hrPayrollValuationEvent).values({
      id: input.id,
      companyId: ctx.companyId,
      personId: input.personId,
      componentId: input.headId,
      headVersion: input.version,
      kind: input.kind,
      predecessorId: input.predecessorId,
      legacyAllocationId: input.legacyAllocationId,
      caseId: input.caseId,
      payrollId: input.payrollId,
      signedCents: input.after.roundedCents - input.before.roundedCents,
      eventJson: boundedJson({
        schemaVersion: 1,
        before: input.before,
        after: input.after,
        rounding: input.rounding,
        basisIds: input.basisIds ?? [],
        ...(input.sourceCorrectionId
          ? { sourceCorrectionId: input.sourceCorrectionId }
          : {}),
        legacyAnchor:
          input.predecessorId === null ? input.legacyAllocationId : null,
      }),
      createdAt: Date.now(),
      createdBy: ctx.userId,
    }),
    q
      .update(hrPayrollMonthComponent)
      .set({ lastValuationEventId: input.id })
      .where(
        and(
          eq(hrPayrollMonthComponent.id, input.headId),
          eq(hrPayrollMonthComponent.companyId, ctx.companyId)
        )
      ),
  ];
}
export async function verifyValuationHeads(
  ctx: HrContext,
  heads: ValuationHead[]
) {
  const ids = heads.flatMap((h) =>
    h.lastValuationEventId ? [h.lastValuationEventId] : []
  );
  if (!ids.length) return;
  const rows: Array<typeof hrPayrollValuationEvent.$inferSelect> = await db()
    .select()
    .from(hrPayrollValuationEvent)
    .where(
      sql`${hrPayrollValuationEvent.companyId}=${ctx.companyId} and ${hrPayrollValuationEvent.id} in(select value from json_each(${JSON.stringify(ids)}))`
    );
  for (const h of heads.filter((h) => h.lastValuationEventId)) {
    const e = rows.find((e) => e.id === h.lastValuationEventId);
    if (
      !e ||
      e.componentId !== h.id ||
      e.personId !== h.personId ||
      e.headVersion !== h.version
    )
      throw new HrError(INVALID, 409);
    const f = JSON.parse(e.eventJson);
    if (
      (e.kind === 'revaluation' || e.kind === 'source_month_anchor') &&
      e.caseId === null &&
      !f.sourceCorrectionId
    )
      throw new HrError(INVALID, 409);
    if (f.sourceCorrectionId) {
      const [posting] = await db()
        .select()
        .from(hrLeaveSourcePosting)
        .where(
          and(
            eq(hrLeaveSourcePosting.companyId, ctx.companyId),
            eq(hrLeaveSourcePosting.correctionId, f.sourceCorrectionId),
            eq(hrLeaveSourcePosting.personId, e.personId),
            eq(hrLeaveSourcePosting.payrollId, e.payrollId)
          )
        )
        .limit(1);
      if (!posting || e.caseId !== null) throw new HrError(INVALID, 409);
    }
    if (
      stable(f.after) !== stable(headPoint(h)) ||
      f.rounding !== h.rounding ||
      rounded(
        parseExact(f.before.exactMinorUnits),
        h.rounding as PayrollRounding
      ) !== f.before.roundedCents ||
      e.signedCents !== f.after.roundedCents - f.before.roundedCents
    )
      throw new HrError(INVALID, 409);
  }
}
/** Uses frozen quantities only. Existing month heads coordinate all ordinary and correcting allocations. */
export async function prepareRevaluationLedger(
  ctx: HrContext,
  original: Original,
  target: ValuationAtom[]
) {
  const oldGroups = groupAtoms(original.currentAtoms),
    newGroups = groupAtoms(target),
    baselineGroups = groupAtoms(original.atoms);
  const keys = [...new Set([...oldGroups.keys(), ...newGroups.keys()])].sort();
  const where = sql`${hrPayrollMonthComponent.companyId}=${ctx.companyId} and ${hrPayrollMonthComponent.personId}=${original.payroll.personId} and ${hrPayrollMonthComponent.economicKey} in(select value from json_each(${JSON.stringify(keys)}))`;
  const heads: ValuationHead[] = await db()
    .select()
    .from(hrPayrollMonthComponent)
    .where(where)
    .orderBy(hrPayrollMonthComponent.id);
  await verifyValuationHeads(ctx, heads);
  if (!original.lineage && original.payroll.windowId) {
    const events: Array<typeof hrPayrollComponentAllocation.$inferSelect> =
      await db()
        .select()
        .from(hrPayrollComponentAllocation)
        .where(
          and(
            eq(hrPayrollComponentAllocation.companyId, ctx.companyId),
            eq(hrPayrollComponentAllocation.payrollId, original.payroll.id),
            eq(hrPayrollComponentAllocation.kind, 'allocation')
          )
        );
    if (events.length !== original.lines.length)
      throw new HrError(INVALID, 409);
    for (const e of events) {
      const line = original.lines.find((l) => l.id === e.lineId),
        h = heads.find((h) => h.id === e.componentId);
      if (
        !line ||
        !h ||
        line.componentKey !== h.economicKey ||
        e.amountCents !== line.amountCents ||
        e.calculationId !== original.calculation.id
      )
        throw new HrError(INVALID, 409);
    }
  }
  const entries = keys.map((k) => {
    const old = oldGroups.get(k),
      next = newGroups.get(k),
      sample = next ?? old!,
      head = heads.find(
        (h) => h.economicKey === k && h.naturalMonth === sample.month
      ),
      zero = {
        exactMinorUnits: { numerator: '0', denominator: '1' },
        roundedCents: 0,
      };
    if (head && (head.currency !== 'SGD' || head.rounding !== sample.rounding))
      throw new HrError(INVALID, 409);
    const anchor =
      !original.lineage && !original.payroll.windowId
        ? baselineGroups.get(k)
        : undefined;
    if (anchor && head)
      throw new HrError(
        'Source-month baseline conflicts with an existing monthly valuation.',
        409
      );
    if (old && !head && !anchor) throw new HrError(INVALID, 409);
    const before = head
      ? headPoint(head)
      : anchor
        ? {
            exactMinorUnits: serialize(anchor.exact),
            roundedCents: rounded(anchor.exact, sample.rounding),
          }
        : zero;
    const value = add(
      subtract(parseExact(before.exactMinorUnits), old?.exact ?? exact(0n, 1n)),
      next?.exact ?? exact(0n, 1n)
    );
    const after = {
      exactMinorUnits: serialize(value),
      roundedCents: rounded(value, sample.rounding),
    };
    return {
      key: k,
      head,
      headId: head?.id ?? getUuid(),
      anchor,
      anchorId: anchor ? getUuid() : null,
      eventId: getUuid(),
      before,
      after,
      sample,
      changed: stable(before) !== stable(after),
      signed:
        (after.roundedCents - before.roundedCents) *
        (sample.type === 'earning' ? 1 : -1),
    };
  });
  const lineEffects = new Map<string, number>();
  const intermediate = new Map(entries.map((e) => [e.key, e.before]));
  for (const lineId of [
    ...new Set([
      ...original.currentAtoms.map((a) => a.originalLineId),
      ...target.map((a) => a.originalLineId),
    ]),
  ].sort()) {
    const oldLine = groupAtoms(
        original.currentAtoms.filter((a) => a.originalLineId === lineId)
      ),
      newLine = groupAtoms(target.filter((a) => a.originalLineId === lineId));
    let cents = 0;
    for (const k of [
      ...new Set([...oldLine.keys(), ...newLine.keys()]),
    ].sort()) {
      const before = intermediate.get(k)!,
        o = oldLine.get(k),
        n = newLine.get(k),
        g = n ?? o!;
      const next = add(
        subtract(parseExact(before.exactMinorUnits), o?.exact ?? exact(0n, 1n)),
        n?.exact ?? exact(0n, 1n)
      );
      const after = {
        exactMinorUnits: serialize(next),
        roundedCents: rounded(next, g.rounding),
      };
      cents += after.roundedCents - before.roundedCents;
      intermediate.set(k, after);
    }
    lineEffects.set(lineId, cents);
  }
  for (const e of entries)
    if (stable(intermediate.get(e.key)) !== stable(e.after))
      throw new HrError(INVALID, 409);
  const signed = entries.reduce((n, e) => n + e.signed, 0);
  const fingerprint = hash(
    entries.map((e) => ({
      key: e.key,
      head: e.head ?? null,
      before: e.before,
      after: e.after,
      anchor: !!e.anchor,
    }))
  );
  return {
    signed,
    fingerprint,
    entries,
    lineEffects,
    guards: () => [
      payrollGuard(
        ctx,
        setCondition(hrPayrollMonthComponent, where, heads, valuationHeadFields)
      ),
    ],
    steps(
      q: ReturnType<typeof db>,
      caseId: string | null,
      sourceCorrectionId?: string
    ): AtomicStep[] {
      return entries.flatMap((e) => {
        if (!e.changed && !e.anchor) return [];
        const steps: AtomicStep[] = [];
        if (!e.head)
          steps.push(
            q.insert(hrPayrollMonthComponent).values({
              id: e.headId,
              companyId: ctx.companyId,
              personId: original.payroll.personId,
              naturalMonth: e.sample.month,
              economicKey: e.key,
              currency: 'SGD',
              rounding: e.sample.rounding,
              exactNumerator: e.before.exactMinorUnits.numerator,
              exactDenominator: e.before.exactMinorUnits.denominator,
              allocatedCents: e.before.roundedCents,
              lastActiveAllocationId: null,
              lastValuationEventId: null,
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              createdBy: ctx.userId,
            })
          );
        if (e.anchor)
          steps.push(
            ...valuationEventSteps(q, ctx, {
              id: e.anchorId!,
              headId: e.headId,
              personId: original.payroll.personId,
              payrollId: original.payroll.id,
              version: 1,
              kind: 'source_month_anchor',
              before: {
                exactMinorUnits: { numerator: '0', denominator: '1' },
                roundedCents: 0,
              },
              after: e.before,
              predecessorId: null,
              legacyAllocationId: null,
              caseId,
              sourceCorrectionId,
              rounding: e.sample.rounding,
              basisIds: e.anchor.atoms.map((a) => a.id),
            })
          );
        if (e.changed) {
          const version = (e.head?.version ?? 1) + 1;
          steps.push(
            q
              .update(hrPayrollMonthComponent)
              .set({
                exactNumerator: e.after.exactMinorUnits.numerator,
                exactDenominator: e.after.exactMinorUnits.denominator,
                allocatedCents: e.after.roundedCents,
                version,
                updatedAt: Date.now(),
              })
              .where(eq(hrPayrollMonthComponent.id, e.headId)),
            ...valuationEventSteps(q, ctx, {
              id: e.eventId,
              headId: e.headId,
              personId: original.payroll.personId,
              payrollId: original.payroll.id,
              version,
              kind: 'revaluation',
              before: e.before,
              after: e.after,
              predecessorId: e.head?.lastValuationEventId ?? e.anchorId,
              legacyAllocationId: e.head?.lastActiveAllocationId ?? null,
              caseId,
              sourceCorrectionId,
              rounding: e.sample.rounding,
              basisIds: [
                ...new Set(
                  [
                    ...(oldGroups.get(e.key)?.atoms ?? []),
                    ...(newGroups.get(e.key)?.atoms ?? []),
                  ].map((a) => a.id)
                ),
              ],
            })
          );
        }
        return steps;
      });
    },
  };
}
