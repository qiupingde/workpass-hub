import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPayrollPaymentItem } from '@/config/db/hr-bank-export-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import {
  hrAdvance,
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import { hrPayrollLineage } from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
  hrPayrollSourceClaim,
} from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { PayrollSettlementSourceRow } from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowPeriod,
  PayrollWindowsLine,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { payrollSnapshot } from '../payroll-settlement/read-model';
import {
  assertPublicPayroll,
  noInternalStagedPayroll,
} from '../payroll-settlement/staged-public-guard';
import { validateFrozenWindowRounding } from '../payroll-windows/frozen-rounding';
import { readBatch } from '../read-batch';
import {
  add,
  economicKey,
  exact,
  parseExact,
  price,
  rounded,
  sameExact,
  serialize,
  type ValuationAtom,
} from './math';
import {
  boundedJson,
  hash,
  HrError,
  INVALID,
  payrollGuard,
  payrollRow,
  period,
  rateSchema,
  setCondition,
  stable,
} from './shared';
import { sourcePostingAtoms } from './source-posting-proof';

const lineShape = z
  .object({
    kind: z.literal('calculated'),
    key: z.string(),
    label: z.string(),
    type: z.enum(['earning', 'deduction']),
    unit: z.enum(['minute', 'hour', 'day', 'occurrence', 'period']),
    category: z.string(),
    actualDates: z.array(z.string()),
    quantity: z.object({ numerator: z.string(), denominator: z.string() }),
    rate: rateSchema
      .omit({ rounding: true })
      .extend({ currency: z.literal('SGD') }),
    rounding: z.enum(['half_up', 'down', 'up']),
    exactMinorUnits: z.object({
      numerator: z.string(),
      denominator: z.string(),
    }),
    amountCents: z.number().int().min(0).max(100000000),
    employeeExplanation: z.string(),
    id: z.string(),
    sourceCount: z.number().int().nonnegative(),
    policyReferences: z.array(z.unknown()),
    managementReason: z.string().nullable(),
  })
  .passthrough();
export async function loadOriginal(ctx: HrContext, value: unknown) {
  const payroll = await payrollRow(ctx, value);
  await assertPublicPayroll(ctx, payroll.id);
  if (
    payroll.mode !== 'source' ||
    payroll.status !== 'approved' ||
    payroll.adjustmentCaseId ||
    !payroll.currentCalculationId
  )
    throw new HrError(
      'Only a verified approved source payroll can be revalued.',
      409
    );
  const snapshot = payrollSnapshot(payroll)!;
  const calcWhere = and(
    eq(hrPayrollCalculation.companyId, ctx.companyId),
    eq(hrPayrollCalculation.id, payroll.currentCalculationId),
    eq(hrPayrollCalculation.payrollId, payroll.id)
  )!;
  const lineWhere = and(
    eq(hrPayrollCalculationLine.companyId, ctx.companyId),
    eq(hrPayrollCalculationLine.calculationId, payroll.currentCalculationId)
  )!;
  const claimWhere = and(
    eq(hrPayrollSourceClaim.companyId, ctx.companyId),
    eq(hrPayrollSourceClaim.payrollId, payroll.id)
  )!;
  const allocationWhere = and(
    eq(hrAllocation.companyId, ctx.companyId),
    eq(hrAllocation.payrollId, payroll.id)
  )!;
  const lineageWhere = and(
    eq(hrPayrollLineage.companyId, ctx.companyId),
    eq(hrPayrollLineage.originalPayrollId, payroll.id)
  )!;
  const [calcs, lines, claims, allocations, lineages, windows] =
    await readBatch<
      [
        Array<typeof hrPayrollCalculation.$inferSelect>,
        Array<typeof hrPayrollCalculationLine.$inferSelect>,
        Array<typeof hrPayrollSourceClaim.$inferSelect>,
        Array<typeof hrAllocation.$inferSelect>,
        Array<typeof hrPayrollLineage.$inferSelect>,
        Array<typeof hrPayrollWindow.$inferSelect>,
      ]
    >([
      db().select().from(hrPayrollCalculation).where(calcWhere),
      db()
        .select()
        .from(hrPayrollCalculationLine)
        .where(lineWhere)
        .orderBy(hrPayrollCalculationLine.ordinal),
      db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(claimWhere)
        .orderBy(hrPayrollSourceClaim.id),
      db()
        .select()
        .from(hrAllocation)
        .where(allocationWhere)
        .orderBy(hrAllocation.id),
      db().select().from(hrPayrollLineage).where(lineageWhere),
      db()
        .select()
        .from(hrPayrollWindow)
        .where(
          and(
            eq(hrPayrollWindow.companyId, ctx.companyId),
            eq(hrPayrollWindow.id, payroll.windowId ?? '')
          )
        ),
    ]);
  const calculation = calcs[0];
  if (
    !calculation ||
    calculation.personId !== payroll.personId ||
    !lines.length ||
    lines.length > 250
  )
    throw new HrError(INVALID, 409);
  let source: any, result: any;
  try {
    source = JSON.parse(calculation.sourceJson);
    result = JSON.parse(calculation.resultJson);
  } catch {
    throw new HrError(INVALID, 409);
  }
  if (
    !Array.isArray(result.lines) ||
    result.lines.length !== lines.length ||
    !Array.isArray(result.sources) ||
    result.sources.length > 1000 ||
    !Array.isArray(source.claims) ||
    source.claims.length !== claims.length ||
    !source.lineSources ||
    !result.totals
  )
    throw new HrError(INVALID, 409);
  const sourceRows = result.sources as PayrollSettlementSourceRow[];
  if (
    allocations.some((a) => !['settled', 'reversed'].includes(a.status)) ||
    allocations
      .filter((a) => a.status === 'settled')
      .reduce((n, a) => n + a.amountCents, 0) !== payroll.allocatedCents
  )
    throw new HrError(INVALID, 409);
  const cashWhere = and(
    eq(hrPayment.companyId, ctx.companyId),
    eq(hrPayment.payrollId, payroll.id)
  )!;
  const bankWhere = and(
    eq(hrPayrollPaymentItem.companyId, ctx.companyId),
    eq(hrPayrollPaymentItem.payrollId, payroll.id)
  )!;
  const advanceIds = JSON.stringify([
    ...new Set(
      allocations.filter((a) => a.status === 'settled').map((a) => a.advanceId)
    ),
  ]);
  const advancesWhere = sql`${hrAdvance.companyId}=${ctx.companyId} and ${hrAdvance.id} in(select value from json_each(${advanceIds}))`;
  const disbursementWhere = sql`${hrPayment.companyId}=${ctx.companyId} and ${hrPayment.advanceId} in(select value from json_each(${advanceIds})) and ${hrPayment.kind}='advance_disbursement'`;
  const [cash, bankItems, advances, disbursements] = await readBatch<
    [
      Array<typeof hrPayment.$inferSelect>,
      Array<typeof hrPayrollPaymentItem.$inferSelect>,
      Array<typeof hrAdvance.$inferSelect>,
      Array<typeof hrPayment.$inferSelect>,
    ]
  >([
    db().select().from(hrPayment).where(cashWhere),
    db().select().from(hrPayrollPaymentItem).where(bankWhere),
    db().select().from(hrAdvance).where(advancesWhere),
    db().select().from(hrPayment).where(disbursementWhere),
  ]);
  if (
    cash.some((p) => p.personId !== payroll.personId || p.currency !== 'SGD') ||
    cash
      .filter((p) => p.kind === 'payroll_payment' && p.status === 'posted')
      .reduce((n, p) => n + p.amountCents, 0) !== payroll.paidCents ||
    bankItems.some((p) => p.personId !== payroll.personId) ||
    bankItems
      .filter((p) => p.status === 'reserved')
      .reduce((n, p) => n + p.amountCents, 0) !== payroll.bankReservedCents
  )
    throw new HrError(INVALID, 409);
  for (const a of allocations.filter((a) => a.status === 'settled')) {
    const advance = advances.find((v) => v.id === a.advanceId);
    if (
      !advance ||
      advance.personId !== payroll.personId ||
      advance.status !== 'disbursed' ||
      advance.currency !== 'SGD' ||
      advance.allocatedCents < a.amountCents ||
      disbursements
        .filter(
          (p) =>
            p.advanceId === advance.id &&
            p.status === 'posted' &&
            p.personId === payroll.personId &&
            p.currency === 'SGD'
        )
        .reduce((n, p) => n + p.amountCents, 0) !== advance.amountCents
    )
      throw new HrError(INVALID, 409);
  }
  for (const c of claims) {
    const frozen = source.claims.find(
      (x: any) => x.componentKey === c.componentKey
    );
    if (
      c.status !== 'active' ||
      c.calculationId !== calculation.id ||
      c.personId !== payroll.personId ||
      !frozen ||
      stable(frozen.snapshot) !== stable(JSON.parse(c.snapshotJson)) ||
      frozen.sourceId !== c.sourceId ||
      frozen.sourceKind !== c.sourceKind ||
      frozen.actualDate !== c.actualDate ||
      frozen.wholeAllocationFingerprint !== c.wholeAllocationFingerprint
    )
      throw new HrError(INVALID, 409);
  }
  const atoms: ValuationAtom[] = [];
  const originalLines: PayrollWindowsLine[] = [];
  for (const row of lines) {
    const parsed = lineShape.safeParse(JSON.parse(row.lineJson));
    if (!parsed.success) throw new HrError(INVALID, 409);
    const line = parsed.data as unknown as PayrollWindowsLine;
    if (
      line.kind !== 'calculated' ||
      line.key !== row.componentKey ||
      line.amountCents !== row.amountCents ||
      line.type !== row.type ||
      line.category !== row.category ||
      stable(line) !== stable(result.lines.find((l: any) => l.key === line.key))
    )
      throw new HrError(INVALID, 409);
    if (payroll.windowId)
      validateFrozenWindowRounding(line.windowRounding, line);
    else if (
      rounded(parseExact(line.exactMinorUnits), line.rounding, 100000000) !==
      line.amountCents
    )
      throw new HrError(INVALID, 409);
    const keys = JSON.parse(row.sourceKeysJson) as string[];
    if (
      !Array.isArray(keys) ||
      !keys.length ||
      stable(keys) !== stable(source.lineSources[line.key])
    )
      throw new HrError(INVALID, 409);
    const dated: ValuationAtom[] = [];
    for (const key of keys) {
      const s = sourceRows.find((x) => x.reference?.key === key);
      if (!s || s.reference.actualDates.length !== 1)
        throw new HrError(INVALID, 409);
      const day = s.reference.actualDates[0]!;
      const claim = source.claims.find((c: any) => c.componentKey === key);
      let quantity = exact(0n, 1n),
        group = '';
      if (line.category === 'monthly_salary') {
        if (
          !claim ||
          claim.snapshot.eligibleDays !== 1 ||
          !Number.isInteger(claim.snapshot.monthDays) ||
          claim.snapshot.monthDays !==
            Number(period(day.slice(0, 7), 'UTC').endOn.slice(8))
        )
          throw new HrError(INVALID, 409);
        quantity = exact(1n, BigInt(claim.snapshot.monthDays));
      } else if (
        ['normal_time', 'premium_time', 'normal_adjustment'].includes(
          line.category
        )
      ) {
        if (!claim) throw new HrError(INVALID, 409);
        const m = claim.snapshot;
        let minutes: number;
        if (line.category === 'normal_time')
          minutes = m.minutes?.normal ?? m.normal;
        else if (line.category === 'normal_adjustment')
          minutes = m.normalDeduction;
        else {
          group = line.label;
          minutes =
            group === 'canonical_overtime' ? m.overtime : m.minutes?.[group];
        }
        if (!Number.isSafeInteger(minutes) || minutes < 0)
          throw new HrError(INVALID, 409);
        quantity = exact(BigInt(minutes), line.unit === 'hour' ? 60n : 1n);
      } else if (
        line.category === 'unpaid_leave' ||
        line.category === 'absence'
      ) {
        if (
          !claim ||
          claim.snapshot.kind !== line.category ||
          !Number.isInteger(claim.snapshot.startMinute) ||
          !Number.isInteger(claim.snapshot.endMinute) ||
          claim.snapshot.endMinute < claim.snapshot.startMinute
        )
          throw new HrError(INVALID, 409);
        quantity = exact(
          BigInt(claim.snapshot.endMinute - claim.snapshot.startMinute),
          line.unit === 'hour' ? 60n : 1n
        );
      } else if (line.category === 'allowance') {
        if (!s.quantity || s.quantityUnit !== line.unit)
          throw new HrError(INVALID, 409);
        quantity = parseExact(s.quantity);
        // Rate keys include the allowance code, never its editable display label.
        const candidate = source.claims
          .filter(
            (c: any) =>
              c.sourceKind === 'quantity_statement' &&
              c.sourceId === s.reference.id &&
              c.snapshot?.code
          )
          .find((c: any) => {
            const probe = {
              category: line.category,
              group: c.snapshot.code,
              type: line.type,
              unit: line.unit,
              rate: { ...line.rate, rounding: line.rounding },
              date: day,
            };
            return economicKey(probe, !!payroll.windowId) === line.key;
          });
        if (!candidate) throw new HrError(INVALID, 409);
        group = candidate.snapshot.code;
      } else if (
        ['bonus', 'reimbursement', 'other_earning', 'other_deduction'].includes(
          line.category
        ) &&
        key.startsWith('manual:')
      ) {
        quantity = exact(1n, 1n);
        group = key.slice(7);
      } else throw new HrError(INVALID, 409);
      const a: ValuationAtom = {
        id: hash({ line: row.id, key, date: day }),
        originalLineId: row.id,
        sourceKey: key,
        date: day,
        category: line.category,
        group,
        label: line.label,
        type: line.type,
        unit: line.unit,
        quantity: serialize(quantity),
        allocatedCents: row.amountCents,
        rate: {
          minorUnits: line.rate.minorUnits,
          per: line.rate.per,
          rounding: line.rounding,
        },
        employeeExplanation: line.employeeExplanation,
      };
      if (economicKey(a, !!payroll.windowId) !== line.key)
        throw new HrError(INVALID, 409);
      dated.push(a);
    }
    const sum = dated.reduce(
      (n, a) => add(n, parseExact(a.quantity)),
      exact(0n, 1n)
    );
    if (
      !sameExact(serialize(sum), line.quantity) ||
      !sameExact(
        serialize(price(sum, { ...line.rate, rounding: line.rounding })),
        line.exactMinorUnits
      ) ||
      stable([...new Set(dated.map((a) => a.date))].sort()) !==
        stable(line.actualDates)
    )
      throw new HrError(INVALID, 409);
    atoms.push(...dated);
    originalLines.push({ ...line, id: row.id });
  }
  if (
    atoms.length > 10000 ||
    new Set(atoms.map((a) => a.id)).size !== atoms.length
  )
    throw new HrError(INVALID, 409);
  const gross = lines
      .filter((l) => l.type === 'earning')
      .reduce((n, l) => n + l.amountCents, 0),
    deductions = lines
      .filter((l) => l.type === 'deduction')
      .reduce((n, l) => n + l.amountCents, 0);
  if (
    gross !== payroll.grossCents ||
    deductions !== payroll.otherDeductionsCents ||
    result.totals.grossCents !== gross ||
    result.totals.otherDeductionsCents !== deductions ||
    result.totals.allocatedCents !== payroll.allocatedCents
  )
    throw new HrError(INVALID, 409);
  const originalFingerprint = hash({
    payrollId: payroll.id,
    personId: payroll.personId,
    snapshot: payroll.snapshotJson,
    calculation,
    lines,
    claims: claims.map((c) => ({
      id: c.id,
      componentKey: c.componentKey,
      snapshotJson: c.snapshotJson,
    })),
    allocations: allocations.map((a) => ({
      id: a.id,
      advanceId: a.advanceId,
      amountCents: a.amountCents,
      status: a.status,
    })),
  });
  const lineage = lineages[0];
  let currentAtoms = atoms;
  let expectedAtoms = atoms;
  let sourcePostings: Array<typeof hrLeaveSourcePosting.$inferSelect> = [];
  let sourceCorrections: Array<typeof hrLeaveSourceCorrection.$inferSelect> =
    [];
  let sourceLeaves: Array<typeof hrLeaveRequest.$inferSelect> = [];
  let sourceManaged: Array<typeof hrLeaveManagedRequest.$inferSelect> = [];
  let sourceApprovals: Array<typeof hrLeaveApprovalTask.$inferSelect> = [];
  let sourceSegments: Array<typeof hrLeaveSegment.$inferSelect> = [];
  const postingWhere = and(
    eq(hrLeaveSourcePosting.companyId, ctx.companyId),
    eq(hrLeaveSourcePosting.lineageId, lineage?.id ?? '')
  )!;
  if (lineage) {
    if (
      lineage.personId !== payroll.personId ||
      lineage.settledAdvanceCents !== payroll.allocatedCents ||
      lineage.originalFingerprint !== originalFingerprint
    )
      throw new HrError(INVALID, 409);
    currentAtoms = JSON.parse(lineage.valuationsJson);
    if (!Array.isArray(currentAtoms)) throw new HrError(INVALID, 409);
    if (currentAtoms.length !== atoms.length) {
      try {
        sourcePostings = await db()
          .select()
          .from(hrLeaveSourcePosting)
          .where(postingWhere)
          .limit(2);
        if (sourcePostings.length !== 1) throw Error('missing source posting');
        sourceCorrections = await db()
          .select()
          .from(hrLeaveSourceCorrection)
          .where(
            and(
              eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
              eq(hrLeaveSourceCorrection.id, sourcePostings[0]!.correctionId)
            )!
          )
          .limit(2);
        if (sourceCorrections.length !== 1)
          throw Error('missing source correction');
        const requestId = sourcePostings[0]!.requestId;
        sourceLeaves = await db()
          .select()
          .from(hrLeaveRequest)
          .where(
            and(
              eq(hrLeaveRequest.companyId, ctx.companyId),
              eq(hrLeaveRequest.id, requestId)
            )!
          )
          .limit(2);
        sourceManaged = await db()
          .select()
          .from(hrLeaveManagedRequest)
          .where(
            and(
              eq(hrLeaveManagedRequest.companyId, ctx.companyId),
              eq(hrLeaveManagedRequest.requestId, requestId)
            )!
          )
          .limit(2);
        const leave = sourceLeaves[0],
          managed = sourceManaged[0];
        if (
          sourceLeaves.length !== 1 ||
          sourceManaged.length !== 1 ||
          !leave ||
          !managed ||
          leave.personId !== payroll.personId ||
          leave.status !== 'approved' ||
          leave.reviewedBy !== sourcePostings[0]!.reviewerId ||
          leave.userId === leave.reviewedBy ||
          managed.currentStep !== managed.stepCount - 1
        )
          throw Error('leave approval missing');
        sourceApprovals = await db()
          .select()
          .from(hrLeaveApprovalTask)
          .where(
            and(
              eq(hrLeaveApprovalTask.companyId, ctx.companyId),
              eq(hrLeaveApprovalTask.requestId, requestId),
              eq(hrLeaveApprovalTask.stepIndex, managed.currentStep),
              eq(hrLeaveApprovalTask.userId, sourcePostings[0]!.reviewerId)
            )!
          )
          .limit(2);
        if (
          sourceApprovals.length !== 1 ||
          sourceApprovals[0]!.decision !== 'approved'
        )
          throw Error('leave reviewer task missing');
        sourceSegments = await db()
          .select()
          .from(hrLeaveSegment)
          .where(
            and(
              eq(hrLeaveSegment.companyId, ctx.companyId),
              eq(hrLeaveSegment.requestId, requestId)
            )!
          )
          .limit(32);
        const savedSegments = JSON.parse(sourceCorrections[0]!.snapshotJson)
          .estimate?.segments;
        const segmentKeys = (rows: any[]) =>
          rows.map((s) => `${s.date}:${s.startMinute}:${s.endMinute}`).sort();
        if (
          !Array.isArray(savedSegments) ||
          stable(segmentKeys(savedSegments)) !==
            stable(segmentKeys(sourceSegments))
        )
          throw Error('leave segments changed');
        expectedAtoms = sourcePostingAtoms({
          posting: sourcePostings[0]!,
          correction: sourceCorrections[0]!,
          baseline: atoms,
          originalFingerprint,
          companyId: ctx.companyId,
          personId: payroll.personId,
          payrollId: payroll.id,
          lineageId: lineage.id,
        });
      } catch {
        throw new HrError(INVALID, 409);
      }
    }
    if (
      currentAtoms.length !== expectedAtoms.length ||
      new Set(currentAtoms.map((a) => a.id)).size !== currentAtoms.length
    )
      throw new HrError(INVALID, 409);
    for (const a of currentAtoms) {
      const old = expectedAtoms.find((o) => o.id === a.id);
      const { currency, ...rate } = a.rate as typeof a.rate & {
        currency?: string;
      };
      if (currency !== undefined && currency !== 'SGD')
        throw new HrError(INVALID, 409);
      rateSchema.parse(rate);
      if (
        !old ||
        !Number.isSafeInteger(a.allocatedCents) ||
        Math.abs(a.allocatedCents) > 100000000 ||
        stable({
          ...old,
          rate: a.rate,
          employeeExplanation: a.employeeExplanation,
          allocatedCents: a.allocatedCents,
        }) !== stable(a)
      )
        throw new HrError(INVALID, 409);
    }
  }
  if (lineage) {
    const seen = new Map<string, ValuationAtom>();
    for (const a of currentAtoms) {
      const prev = seen.get(a.originalLineId);
      if (prev && prev.allocatedCents !== a.allocatedCents)
        throw new HrError(INVALID, 409);
      seen.set(a.originalLineId, a);
    }
    if (
      [...seen.values()].reduce(
        (n, a) => n + (a.type === 'earning' ? 1 : -1) * a.allocatedCents,
        0
      ) !== lineage.earnedCents
    )
      throw new HrError(INVALID, 409);
  }
  const w = windows[0],
    p = source.state?.period;
  if (!p || typeof p.timezone !== 'string') throw new HrError(INVALID, 409);
  const descriptor: PayrollWindowPeriod = w
    ? {
        kind: 'regular_window',
        windowId: w.id,
        startOn: w.startOn,
        endOn: w.endOn,
        postingMonth: w.postingMonth,
        scheduledPayOn: w.scheduledPayOn,
        naturalMonths: [
          ...new Set(atoms.map((a) => a.date.slice(0, 7))),
        ].sort(),
        timezone: w.timezone,
        fixedAllowancePosting: 'month_end',
      }
    : {
        kind: 'source_month',
        windowId: null,
        startOn: p.startOn,
        endOn: p.endOn,
        postingMonth: payroll.period,
        scheduledPayOn: null,
        naturalMonths: [payroll.period],
        timezone: p.timezone,
        fixedAllowancePosting: null,
      };
  if (!!w !== !!payroll.windowId) throw new HrError(INVALID, 409);
  boundedJson(atoms);
  return {
    payroll,
    snapshot,
    calculation,
    lines,
    claims,
    allocations,
    lineage,
    atoms,
    currentAtoms,
    originalLines,
    sourceRows,
    source,
    result,
    originalFingerprint,
    period: descriptor,
    guards: () => [
      payrollGuard(ctx, noInternalStagedPayroll(ctx, payroll.id)),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.version}=${payroll.version} and ${hrPayroll.status}='approved' and ${hrPayroll.snapshotJson}=${payroll.snapshotJson})`
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollCalculation, calcWhere, calcs, [
          'id',
          'inputJson',
          'sourceJson',
          'resultJson',
          'sourceFingerprint',
          'intentFingerprint',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollCalculationLine, lineWhere, lines, [
          'id',
          'lineJson',
          'sourceKeysJson',
          'amountCents',
          'componentKey',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollSourceClaim, claimWhere, claims, [
          'id',
          'status',
          'snapshotJson',
          'calculationId',
          'componentKey',
          'wholeAllocationFingerprint',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrAllocation, allocationWhere, allocations, [
          'id',
          'status',
          'version',
          'advanceId',
          'amountCents',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayment, cashWhere, cash, [
          'id',
          'version',
          'personId',
          'currency',
          'kind',
          'status',
          'amountCents',
          'reversesPaymentId',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollPaymentItem, bankWhere, bankItems, [
          'id',
          'version',
          'personId',
          'status',
          'amountCents',
          'paymentId',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrAdvance, advancesWhere, advances, [
          'id',
          'personId',
          'status',
          'currency',
          'amountCents',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayment, disbursementWhere, disbursements, [
          'id',
          'personId',
          'status',
          'currency',
          'amountCents',
        ])
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollLineage, lineageWhere, lineages, [
          'id',
          'version',
          'earnedCents',
          'settledAdvanceCents',
          'returnedCents',
          'recoverableCents',
          'valuationsJson',
          'originalFingerprint',
        ])
      ),
      ...(sourcePostings.length
        ? [
            payrollGuard(
              ctx,
              setCondition(hrLeaveSourcePosting, postingWhere, sourcePostings, [
                'id',
                'companyId',
                'personId',
                'correctionId',
                'requestId',
                'payrollId',
                'lineageId',
                'originalFingerprint',
                'targetFingerprint',
                'targetAtomsJson',
                'signedDeltaCents',
                'lineageVersion',
                'beforeJson',
                'afterJson',
                'reviewerId',
                'approvedAt',
              ])
            ),
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveSourceCorrection,
                and(
                  eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
                  eq(
                    hrLeaveSourceCorrection.id,
                    sourcePostings[0]!.correctionId
                  )
                )!,
                sourceCorrections,
                [
                  'id',
                  'companyId',
                  'personId',
                  'requestId',
                  'kind',
                  'sourceFingerprint',
                  'snapshotJson',
                  'createdBy',
                  'status',
                  'version',
                ]
              )
            ),
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveRequest,
                and(
                  eq(hrLeaveRequest.companyId, ctx.companyId),
                  eq(hrLeaveRequest.id, sourcePostings[0]!.requestId)
                )!,
                sourceLeaves,
                [
                  'id',
                  'companyId',
                  'personId',
                  'userId',
                  'status',
                  'version',
                  'reviewedBy',
                ]
              )
            ),
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveManagedRequest,
                and(
                  eq(hrLeaveManagedRequest.companyId, ctx.companyId),
                  eq(
                    hrLeaveManagedRequest.requestId,
                    sourcePostings[0]!.requestId
                  )
                )!,
                sourceManaged,
                [
                  'requestId',
                  'companyId',
                  'currentStep',
                  'stepCount',
                  'snapshotJson',
                ]
              )
            ),
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveApprovalTask,
                and(
                  eq(hrLeaveApprovalTask.companyId, ctx.companyId),
                  eq(
                    hrLeaveApprovalTask.requestId,
                    sourcePostings[0]!.requestId
                  ),
                  eq(
                    hrLeaveApprovalTask.stepIndex,
                    sourceManaged[0]!.currentStep
                  ),
                  eq(hrLeaveApprovalTask.userId, sourcePostings[0]!.reviewerId)
                )!,
                sourceApprovals,
                [
                  'id',
                  'companyId',
                  'requestId',
                  'stepIndex',
                  'userId',
                  'decision',
                ]
              )
            ),
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveSegment,
                and(
                  eq(hrLeaveSegment.companyId, ctx.companyId),
                  eq(hrLeaveSegment.requestId, sourcePostings[0]!.requestId)
                )!,
                sourceSegments,
                [
                  'id',
                  'companyId',
                  'requestId',
                  'date',
                  'startMinute',
                  'endMinute',
                  'chargeMinutes',
                ]
              )
            ),
          ]
        : []),
    ],
  };
}
export type Original = Awaited<ReturnType<typeof loadOriginal>>;
