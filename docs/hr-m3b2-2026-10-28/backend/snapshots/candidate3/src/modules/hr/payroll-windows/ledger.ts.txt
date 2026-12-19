import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrPayrollValuationEvent } from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollCalculationLine } from '@/config/db/hr-payroll-settlement-schema';
import {
  hrPayrollComponentAllocation,
  hrPayrollMonthComponent,
} from '@/config/db/hr-payroll-window-schema';
import type {
  PayrollSettlementCalculatedLine,
  PayrollSettlementTotals,
} from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowRounding,
  PayrollWindowsLine,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  valuationEventSteps,
  verifyValuationHeads,
} from '../payroll-adjustments/valuation-ledger';
import { PayrollCalculationError } from '../payroll-settlement/math';
import {
  boundedJson,
  hash,
  HrError,
  payrollGuard,
  setCondition,
  stable,
  type PayrollRow,
} from '../payroll-settlement/shared';
import { readBatch } from '../read-batch';
import { validateFrozenWindowRounding } from './frozen-rounding';
import { allocatePayrollWindowComponent } from './rounding';

export type Head = typeof hrPayrollMonthComponent.$inferSelect;
type Allocation = typeof hrPayrollComponentAllocation.$inferSelect;
const headFields = [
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
export const WINDOW_SUCCESSOR =
  'This payroll has a later monthly component allocation. Reverse later unpaid windows first.';

export function employeeRounding(
  value: PayrollWindowRounding
): PayrollWindowRounding {
  return {
    ...value,
    disclosure: 'current_only',
    prior: null,
    cumulative: null,
  };
}

/** Read heads once, calculate exactly, then return all prebuilt CAS/apply steps. */
export async function prepareWindowRounding(
  ctx: HrContext,
  personId: string,
  input: PayrollSettlementCalculatedLine[],
  headOverrides: Head[] = []
) {
  const identities = input.map((line) => {
    const months = [...new Set(line.actualDates.map((d) => d.slice(0, 7)))];
    if (months.length !== 1)
      throw new HrError(
        'Window payroll components must belong to one natural month.',
        409
      );
    return { line, naturalMonth: months[0]!, economicKey: line.key };
  });
  const captured = JSON.stringify(
    identities.map((x) => ({ month: x.naturalMonth, key: x.economicKey }))
  );
  const where = sql`${hrPayrollMonthComponent.companyId}=${ctx.companyId} and ${hrPayrollMonthComponent.personId}=${personId} and exists(select 1 from json_each(${captured}) j where json_extract(j.value,'$.month')=${hrPayrollMonthComponent.naturalMonth} and json_extract(j.value,'$.key')=${hrPayrollMonthComponent.economicKey})`;
  const heads: Head[] = await db()
    .select()
    .from(hrPayrollMonthComponent)
    .where(where)
    .orderBy(hrPayrollMonthComponent.id);
  await verifyValuationHeads(ctx, heads);
  const entries = identities.map(({ line, naturalMonth, economicKey }) => {
    const original = heads.find(
      (r) => r.naturalMonth === naturalMonth && r.economicKey === economicKey
    );
    const head = headOverrides.find((r) => r.id === original?.id) ?? original;
    if (head && (head.currency !== 'SGD' || head.rounding !== line.rounding))
      throw new HrError(
        'Monthly payroll rounding sources changed. Preview again before continuing.',
        409
      );
    const allocation = allocatePayrollWindowComponent({
      priorExactMinorUnits: head
        ? { numerator: head.exactNumerator, denominator: head.exactDenominator }
        : { numerator: '0', denominator: '1' },
      priorRoundedCents: head?.allocatedCents ?? 0,
      currentExactMinorUnits: line.exactMinorUnits,
      rounding: line.rounding,
    });
    const rounding: PayrollWindowRounding = {
      basis: 'monthly_component_cumulative',
      naturalMonth,
      componentKey: economicKey,
      rounding: line.rounding,
      disclosure: 'complete',
      ...allocation,
      allocationId: null,
    };
    return {
      line,
      head,
      headId: head?.id ?? getUuid(),
      eventId: getUuid(),
      valuationId: getUuid(),
      naturalMonth,
      economicKey,
      rounding,
    };
  });
  const fingerprint = hash(
    heads.map((original) => {
      const h = headOverrides.find((r) => r.id === original.id) ?? original;
      return {
        id: h.id,
        naturalMonth: h.naturalMonth,
        economicKey: h.economicKey,
        version: h.version,
        numerator: h.exactNumerator,
        denominator: h.exactDenominator,
        allocatedCents: h.allocatedCents,
        lastActiveAllocationId: h.lastActiveAllocationId,
        lastValuationEventId: h.lastValuationEventId,
      };
    })
  );
  const lines: Array<
    PayrollSettlementCalculatedLine & { windowRounding: PayrollWindowRounding }
  > = entries.map((e) => ({
    ...e.line,
    amountCents: e.rounding.current.allocatedCents,
    windowRounding: e.rounding,
  }));
  return {
    lines,
    fingerprint,
    guards: (): AtomicStep[] => [
      payrollGuard(
        ctx,
        setCondition(hrPayrollMonthComponent, where, heads, headFields)
      ),
    ],
    async prepareApply(
      payrollId: string,
      windowId: string,
      calculationId: string
    ) {
      const lineWhere = and(
        eq(hrPayrollCalculationLine.companyId, ctx.companyId),
        eq(hrPayrollCalculationLine.calculationId, calculationId)
      )!;
      const savedLines: Array<typeof hrPayrollCalculationLine.$inferSelect> =
        await db().select().from(hrPayrollCalculationLine).where(lineWhere);
      if (
        savedLines.length !== entries.length ||
        entries.some(
          (e) =>
            !savedLines.some(
              (l) =>
                l.componentKey === e.line.key &&
                l.amountCents === e.rounding.current.allocatedCents
            )
        )
      )
        throw new HrError(
          'Monthly payroll rounding sources changed. Preview again before continuing.',
          409
        );
      for (const e of entries) {
        const line = savedLines.find((l) => l.componentKey === e.line.key)!;
        let frozen: PayrollWindowsLine;
        try {
          frozen = JSON.parse(line.lineJson);
        } catch {
          throw new HrError(
            'Monthly payroll allocation history is unavailable or invalid.',
            409
          );
        }
        const validated = validateFrozenWindowRounding(
          frozen.windowRounding,
          frozen
        );
        if (stable(validated) !== stable(e.rounding))
          throw new HrError(
            'Monthly payroll allocation history is unavailable or invalid.',
            409
          );
      }
      const now = Date.now();
      return (q: ReturnType<typeof db>): AtomicStep[] => [
        payrollGuard(
          ctx,
          setCondition(hrPayrollCalculationLine, lineWhere, savedLines, [
            'id',
            'componentKey',
            'amountCents',
            'lineJson',
          ])
        ),
        ...entries.flatMap((e): AtomicStep[] => {
          const version = (e.head?.version ?? 1) + 1;
          const lineId = savedLines.find(
            (l) => l.componentKey === e.line.key
          )!.id;
          const frozen: PayrollWindowRounding = {
            ...e.rounding,
            allocationId: e.eventId,
          };
          return [
            ...(!e.head
              ? [
                  q.insert(hrPayrollMonthComponent).values({
                    id: e.headId,
                    companyId: ctx.companyId,
                    personId,
                    naturalMonth: e.naturalMonth,
                    economicKey: e.economicKey,
                    currency: 'SGD',
                    rounding: e.line.rounding,
                    exactNumerator: '0',
                    exactDenominator: '1',
                    allocatedCents: 0,
                    lastActiveAllocationId: null,
                    version: 1,
                    createdAt: now,
                    updatedAt: now,
                    createdBy: ctx.userId,
                  }),
                ]
              : []),
            q.insert(hrPayrollComponentAllocation).values({
              id: e.eventId,
              companyId: ctx.companyId,
              personId,
              componentId: e.headId,
              windowId,
              payrollId,
              calculationId,
              lineId,
              kind: 'allocation',
              headVersion: version,
              priorActiveAllocationId: e.head?.lastActiveAllocationId ?? null,
              reversesId: null,
              amountCents: frozen.current.allocatedCents,
              allocationJson: boundedJson(frozen),
              createdAt: now,
              createdBy: ctx.userId,
            }),
            q
              .update(hrPayrollMonthComponent)
              .set({
                exactNumerator:
                  e.rounding.cumulative!.exactMinorUnits.numerator,
                exactDenominator:
                  e.rounding.cumulative!.exactMinorUnits.denominator,
                allocatedCents: e.rounding.cumulative!.roundedCents,
                lastActiveAllocationId: e.eventId,
                version,
                updatedAt: now,
              })
              .where(
                and(
                  eq(hrPayrollMonthComponent.companyId, ctx.companyId),
                  eq(hrPayrollMonthComponent.id, e.headId)
                )
              ),
            ...valuationEventSteps(q, ctx, {
              id: e.valuationId,
              headId: e.headId,
              personId,
              payrollId,
              version,
              kind: 'allocation',
              before: frozen.prior!,
              after: frozen.cumulative!,
              predecessorId: e.head?.lastValuationEventId ?? null,
              legacyAllocationId: e.eventId,
              caseId: null,
              rounding: e.line.rounding,
            }),
          ];
        }),
      ];
    },
  };
}

export function windowTotals(
  lines: PayrollWindowsLine[],
  allocatedCents: number
): PayrollSettlementTotals {
  const sum = (type: 'earning' | 'deduction') => {
    const value = lines
      .filter((l) => l.type === type)
      .reduce((n, l) => n + BigInt(l.amountCents), 0n);
    if (value > 100_000_000n)
      throw new PayrollCalculationError('payroll_amount_limit');
    return Number(value);
  };
  const grossCents = sum('earning'),
    otherDeductionsCents = sum('deduction');
  const netCents = grossCents - otherDeductionsCents - allocatedCents;
  if (netCents < 0)
    throw new PayrollCalculationError('payroll_deductions_exceed_gross');
  return {
    currency: 'SGD',
    grossCents,
    otherDeductionsCents,
    allocatedCents,
    netCents,
  };
}

export async function prepareWindowReversal(
  ctx: HrContext,
  payroll: PayrollRow
) {
  const invalid = () =>
    new HrError(
      'Monthly payroll allocation history is unavailable or invalid.',
      409
    );
  const payrollId = payroll.id;
  const where = sql`${hrPayrollComponentAllocation.companyId}=${ctx.companyId} and ${hrPayrollComponentAllocation.payrollId}=${payrollId} and ${hrPayrollComponentAllocation.kind}='allocation' and not exists(select 1 from ${hrPayrollComponentAllocation} r where r.company_id=${ctx.companyId} and r.reverses_id=${hrPayrollComponentAllocation.id})`;
  const headWhere = sql`${hrPayrollMonthComponent.companyId}=${ctx.companyId} and ${hrPayrollMonthComponent.id} in(select ${hrPayrollComponentAllocation.componentId} from ${hrPayrollComponentAllocation} where ${where})`;
  const lineWhere = and(
    eq(hrPayrollCalculationLine.companyId, ctx.companyId),
    eq(
      hrPayrollCalculationLine.calculationId,
      payroll.currentCalculationId ?? ''
    )
  )!;
  const [allocations, heads, lines] = await readBatch<
    [Allocation[], Head[], Array<typeof hrPayrollCalculationLine.$inferSelect>]
  >([
    db()
      .select()
      .from(hrPayrollComponentAllocation)
      .where(where)
      .orderBy(hrPayrollComponentAllocation.id),
    db()
      .select()
      .from(hrPayrollMonthComponent)
      .where(headWhere)
      .orderBy(hrPayrollMonthComponent.id),
    db().select().from(hrPayrollCalculationLine).where(lineWhere),
  ]);
  if (
    payroll.status === 'approved' &&
    (!lines.length || lines.length !== allocations.length)
  )
    throw invalid();
  if (payroll.status === 'draft' && allocations.length) throw invalid();
  const priorWhere = sql`${hrPayrollComponentAllocation.companyId}=${ctx.companyId} and (${hrPayrollComponentAllocation.id} in(select value from json_each(${JSON.stringify(allocations.flatMap((a) => (a.priorActiveAllocationId ? [a.priorActiveAllocationId] : [])))})) or ${hrPayrollComponentAllocation.reversesId} in(select value from json_each(${JSON.stringify(allocations.flatMap((a) => (a.priorActiveAllocationId ? [a.priorActiveAllocationId] : [])))})))`;
  const predecessors: Allocation[] = await db()
    .select()
    .from(hrPayrollComponentAllocation)
    .where(priorWhere);
  await verifyValuationHeads(ctx, heads);
  const unified: Array<typeof hrPayrollValuationEvent.$inferSelect> = await db()
    .select()
    .from(hrPayrollValuationEvent)
    .where(
      sql`${hrPayrollValuationEvent.companyId}=${ctx.companyId} and ${hrPayrollValuationEvent.kind}='allocation' and ${hrPayrollValuationEvent.legacyAllocationId} in(select value from json_each(${JSON.stringify(allocations.map((a) => a.id))}))`
    );
  let blocked = false;
  const snapshots = allocations.map((a) => {
    try {
      const saved = validateFrozenWindowRounding(JSON.parse(a.allocationJson));
      const head = heads.find((h) => h.id === a.componentId);
      const line = lines.find((l) => l.id === a.lineId);
      if (
        !head ||
        !line ||
        a.personId !== payroll.personId ||
        a.windowId !== payroll.windowId ||
        a.calculationId !== payroll.currentCalculationId ||
        !saved.prior ||
        !saved.cumulative ||
        saved.basis !== 'monthly_component_cumulative' ||
        saved.disclosure !== 'complete' ||
        saved.allocationId !== a.id ||
        saved.componentKey !== line.componentKey ||
        saved.componentKey !== head.economicKey ||
        saved.naturalMonth !== head.naturalMonth ||
        saved.rounding !== head.rounding ||
        saved.current.allocatedCents !== a.amountCents ||
        a.amountCents !== line.amountCents
      )
        throw invalid();
      const computed = allocatePayrollWindowComponent({
        priorExactMinorUnits: saved.prior.exactMinorUnits,
        priorRoundedCents: saved.prior.roundedCents,
        currentExactMinorUnits: saved.current.exactMinorUnits,
        rounding: saved.rounding,
      });
      if (
        stable(computed) !==
        stable({
          prior: saved.prior,
          current: saved.current,
          cumulative: saved.cumulative,
        })
      )
        throw invalid();
      const frozenLine = JSON.parse(line.lineJson) as PayrollWindowsLine;
      validateFrozenWindowRounding(frozenLine.windowRounding, frozenLine);
      if (
        !frozenLine.windowRounding ||
        stable({ ...frozenLine.windowRounding, allocationId: a.id }) !==
          stable(saved) ||
        stable(frozenLine.exactMinorUnits) !==
          stable(saved.current.exactMinorUnits)
      )
        throw invalid();
      const unifiedAllocation = unified.find(
        (e) => e.legacyAllocationId === a.id
      );
      if (unifiedAllocation) {
        const point = JSON.parse(unifiedAllocation.eventJson);
        if (
          unifiedAllocation.componentId !== head.id ||
          unifiedAllocation.headVersion !== a.headVersion ||
          unifiedAllocation.personId !== payroll.personId ||
          stable(point.before) !== stable(saved.prior) ||
          stable(point.after) !== stable(saved.cumulative) ||
          point.rounding !== head.rounding ||
          unifiedAllocation.signedCents !== a.amountCents
        )
          throw invalid();
      } else if (a.priorActiveAllocationId) {
        const prior = predecessors.find(
          (p) => p.id === a.priorActiveAllocationId
        );
        if (
          !prior ||
          prior.kind !== 'allocation' ||
          prior.componentId !== head.id ||
          prior.personId !== payroll.personId ||
          predecessors.some((p) => p.reversesId === prior.id)
        )
          throw invalid();
        const priorValue = validateFrozenWindowRounding(
          JSON.parse(prior.allocationJson)
        );
        if (stable(priorValue.cumulative) !== stable(saved.prior))
          throw invalid();
      } else if (
        stable(saved.prior) !==
        stable({
          exactMinorUnits: { numerator: '0', denominator: '1' },
          roundedCents: 0,
        })
      )
        throw invalid();
      if (head.lastActiveAllocationId !== a.id) blocked = true;
      else if (
        head.exactNumerator !== saved.cumulative.exactMinorUnits.numerator ||
        head.exactDenominator !==
          saved.cumulative.exactMinorUnits.denominator ||
        head.allocatedCents !== saved.cumulative.roundedCents
      ) {
        if (head.lastValuationEventId) blocked = true;
        else throw invalid();
      }
      return { a, saved, head, reverseId: getUuid(), valuationId: getUuid() };
    } catch {
      throw invalid();
    }
  });
  return {
    blocked,
    reversedHeads: snapshots.map(
      ({ head, saved, a, valuationId }): Head => ({
        ...head,
        exactNumerator: saved.prior!.exactMinorUnits.numerator,
        exactDenominator: saved.prior!.exactMinorUnits.denominator,
        allocatedCents: saved.prior!.roundedCents,
        lastActiveAllocationId: a.priorActiveAllocationId,
        lastValuationEventId: valuationId,
        version: head.version + 1,
      })
    ),
    steps(q: ReturnType<typeof db>): AtomicStep[] {
      if (blocked) throw new HrError(WINDOW_SUCCESSOR, 409);
      return [
        payrollGuard(
          ctx,
          setCondition(hrPayrollComponentAllocation, where, allocations, [
            'id',
            'componentId',
            'headVersion',
            'allocationJson',
            'priorActiveAllocationId',
            'lineId',
            'calculationId',
            'amountCents',
          ])
        ),
        payrollGuard(
          ctx,
          setCondition(hrPayrollComponentAllocation, priorWhere, predecessors, [
            'id',
            'kind',
            'componentId',
            'personId',
            'reversesId',
            'allocationJson',
          ])
        ),
        payrollGuard(
          ctx,
          setCondition(hrPayrollCalculationLine, lineWhere, lines, [
            'id',
            'componentKey',
            'amountCents',
            'lineJson',
          ])
        ),
        payrollGuard(
          ctx,
          setCondition(hrPayrollMonthComponent, headWhere, heads, headFields),
          WINDOW_SUCCESSOR
        ),
        ...snapshots.flatMap(
          ({ a, saved, head, reverseId, valuationId }): AtomicStep[] => [
            q.insert(hrPayrollComponentAllocation).values({
              id: reverseId,
              companyId: ctx.companyId,
              personId: a.personId,
              componentId: head.id,
              windowId: a.windowId,
              payrollId,
              calculationId: a.calculationId,
              lineId: a.lineId,
              kind: 'reversal',
              headVersion: head.version + 1,
              priorActiveAllocationId: a.id,
              reversesId: a.id,
              amountCents: a.amountCents,
              allocationJson: a.allocationJson,
              createdAt: Date.now(),
              createdBy: ctx.userId,
            }),
            q
              .update(hrPayrollMonthComponent)
              .set({
                exactNumerator: saved.prior!.exactMinorUnits.numerator,
                exactDenominator: saved.prior!.exactMinorUnits.denominator,
                allocatedCents: saved.prior!.roundedCents,
                lastActiveAllocationId: a.priorActiveAllocationId,
                version: head.version + 1,
                updatedAt: Date.now(),
              })
              .where(
                and(
                  eq(hrPayrollMonthComponent.id, head.id),
                  eq(hrPayrollMonthComponent.companyId, ctx.companyId)
                )
              ),
            ...valuationEventSteps(q, ctx, {
              id: valuationId,
              headId: head.id,
              personId: a.personId,
              payrollId,
              version: head.version + 1,
              kind: 'reversal',
              before: saved.cumulative!,
              after: saved.prior!,
              predecessorId: head.lastValuationEventId,
              legacyAllocationId: reverseId,
              caseId: null,
              rounding: saved.rounding,
            }),
          ]
        ),
      ];
    },
  };
}
