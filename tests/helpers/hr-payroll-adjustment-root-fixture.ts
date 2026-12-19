import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

import type {
  PayrollAdjustmentDetail,
  PayrollAdjustmentIntent,
  PayrollAdjustmentLine,
  PayrollAdjustmentMutationResult,
  PayrollAdjustmentOriginal,
  PayrollAdjustmentPreview,
} from '../../src/config/hr/payroll-adjustments';
import type {
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
} from '../../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '../../src/config/hr/payroll-windows';
import { monthlyPayrollPolicy } from './hr-payroll-policy-fixture';
import { quantityFixture } from './hr-work-quantities-fixture';

/** Independent root integration fixture. Only initial identity/configuration is seeded.
 * Wages, allocation, approval, payments and adjustments use actual service commands. */
export async function adjustmentRootFixture(
  options: {
    advance?: number;
    amount?: number;
    month?: string;
    unpaidRateCents?: number;
  } = {}
) {
  const f = await quantityFixture();
  const { db } = await import('../../src/core/db');
  const { singaporeToday } = await import('../../src/modules/hr/core');
  const { hrPayroll, hrPayment, hrAdvance } =
    await import('../../src/config/db/hr-operations-schema');
  const { payrollWindowsCommand: windows, getPayrollWindows: windowsGet } =
    await import('../../src/modules/hr/payroll-windows');
  const { payrollSettlementCommand: settlement } =
    await import('../../src/modules/hr/payroll-settlement');
  const {
    payrollAdjustmentCommand: adjustment,
    getPayrollAdjustments: adjustmentGet,
  } = await import('../../src/modules/hr/payroll-adjustments');
  const amount = options.amount ?? 100_000;
  const month = options.month ?? '2030-09';
  const startOn = `${month}-01`;
  const endOn = `${month}-${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()}`;
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Independent synthetic valuation employer',
    startOn: '2030-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  const definition = monthlyPayrollPolicy();
  if (
    options.unpaidRateCents !== undefined &&
    definition.deductions.kind === 'explicit_coverage'
  ) {
    definition.deductions.unit = 'hour';
    definition.deductions.unpaidLeave = {
      enabled: true,
      rate: {
        currency: 'SGD',
        minorUnits: options.unpaidRateCents,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    };
  }
  assert.equal(definition.base.kind, 'monthly_salary');
  if (definition.base.kind === 'monthly_salary')
    definition.base.amountCents = amount;
  const policy = (await settlement(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await settlement(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const intent: PayrollWindowsIntent = {
    personId: f.person.id,
    window: {
      kind: 'regular',
      startOn,
      endOn,
      postingMonth: '2030-10',
      scheduledPayOn: '2030-10-20',
      fixedAllowancePosting: 'month_end',
    },
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Independent root published wage',
    managementNote: 'Synthetic private note',
  };
  const initial = (await windows(f.admin, 'preview', {
    intent,
  })) as PayrollWindowsPreview;
  assert.equal(initial.status, 'ready', JSON.stringify(initial.issues));
  const original = (await windows(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: initial.sourceFingerprint,
    expectedIntentFingerprint: initial.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const payrollRow = async (id = original.id) => {
    const [row] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, id));
    assert.ok(row);
    return row;
  };
  const originalDetail = async (extra: Record<string, unknown> = {}) =>
    windowsGet(f.admin, {
      view: 'payroll',
      scope: 'management',
      id: original.id,
      settlementRepresentation: 'adjustments_v3',
      ...extra,
    }) as Promise<PayrollWindowsDetail>;
  let advanceId: string | undefined;
  if (options.advance) {
    // An advance must be actually disbursed as of today before it can be allocated,
    // even when this synthetic payroll window is in the future.
    const advanceDate = startOn < singaporeToday() ? startOn : singaporeToday();
    const advance = await f.operationsCommand(f.admin, 'advance.create', {
      personId: f.person.id,
      amountCents: options.advance,
      occurredOn: advanceDate,
      reason: 'Independent synthetic settled advance',
      idempotencyKey: randomUUID(),
    });
    advanceId = advance.id;
    await f.operationsCommand(f.contexts.finance!, 'advance.approve', {
      id: advance.id,
      version: 1,
      reason: 'Independent synthetic review',
      idempotencyKey: randomUUID(),
    });
    await f.operationsCommand(f.admin, 'advance.disburse', {
      id: advance.id,
      version: 2,
      occurredOn: advanceDate,
      method: 'cash',
      reference: 'Synthetic advance',
      idempotencyKey: randomUUID(),
    });
    await f.operationsCommand(f.admin, 'payroll.allocate', {
      payrollId: original.id,
      advanceId: advance.id,
      amountCents: options.advance,
      version: 1,
      advanceVersion: 3,
      idempotencyKey: randomUUID(),
    });
    const before = await originalDetail();
    const preview = (await windows(f.admin, 'preview', {
      intent,
      payrollId: original.id,
      expectedVersion: before.version,
    })) as PayrollWindowsPreview;
    await windows(f.admin, 'draft.refresh', {
      id: original.id,
      version: before.version,
      intent,
      expectedSourceFingerprint: preview.sourceFingerprint,
      expectedIntentFingerprint: preview.intentFingerprint,
      idempotencyKey: randomUUID(),
    });
  }
  const approvedInput = await originalDetail();
  await windows(f.contexts.finance!, 'approve', {
    id: original.id,
    version: approvedInput.version,
    calculationId: approvedInput.calculationId,
    expectedSourceFingerprint: approvedInput.sourceFingerprint,
    reason: 'Independent root approval',
    idempotencyKey: randomUUID(),
  });
  const frozen = await originalDetail();
  assert.equal(frozen.totals.netCents, amount - (options.advance ?? 0));
  await windows(f.admin, 'publication.publish', {
    id: original.id,
    version: frozen.version,
    calculationId: frozen.calculationId,
    expectedLatestPublicationId: null,
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });

  const adjustmentDetail = async (id: string) =>
    adjustmentGet(f.admin, {
      view: 'case',
      scope: 'management',
      id,
    }) as Promise<PayrollAdjustmentDetail>;
  const originalState = async () =>
    adjustmentGet(f.admin, {
      view: 'original',
      id: original.id,
    }) as Promise<PayrollAdjustmentOriginal>;
  const newIntent = async (
    target: number
  ): Promise<PayrollAdjustmentIntent> => {
    const first = (await adjustmentGet(f.admin, {
      view: 'originalLines',
      id: original.id,
      page: 1,
      pageSize: 50,
    })) as PayrollSettlementPage<PayrollAdjustmentLine>;
    assert.equal(
      first.total,
      first.items.length,
      'Synthetic fixture must fit one page'
    );
    const base = first.items.filter((l) => l.category === 'monthly_salary');
    assert.ok(base.length > 0, 'Actual original monthly salary lines required');
    return {
      kind: 'revaluation',
      originalPayrollId: original.id,
      postingMonth: '2030-10',
      scheduledPayOn: '2030-10-21',
      rateChanges: base.map((line) => {
        assert.ok(line.rate, 'Full-month fixture retains one rate segment');
        return {
          originalLineId: line.originalLineId,
          effectiveFrom: startOn,
          effectiveUntil: endOn,
          rate: { ...line.rate, minorUnits: target },
          employeeExplanation: 'Explicit synthetic rate revaluation',
        };
      }),
      employeeNote: 'Independent current rate adjustment',
      managementReason: 'Independent root financial path verification',
    };
  };
  const draft = async (target: number) => {
    const intent = await newIntent(target);
    const preview = (await adjustment(f.admin, 'preview', {
      intent,
    })) as PayrollAdjustmentPreview;
    assert.equal(preview.status, 'ready', JSON.stringify(preview.blockerCodes));
    const row = (await adjustment(f.admin, 'draft.create', {
      intent,
      expectedSourceFingerprint: preview.sourceFingerprint,
      expectedIntentFingerprint: preview.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollAdjustmentMutationResult;
    return { row, preview, intent };
  };
  const approve = async (id: string) => {
    const d = await adjustmentDetail(id);
    const body = {
      id,
      version: d.version,
      calculationId: d.calculationId,
      expectedSourceFingerprint: d.sourceFingerprint,
      reason: 'Independent root finance approval',
      idempotencyKey: randomUUID(),
    };
    const result = (await adjustment(
      f.contexts.finance!,
      'approve',
      body
    )) as PayrollAdjustmentMutationResult;
    return { result, body, detail: await adjustmentDetail(id) };
  };
  const revalue = async (target: number) => {
    const d = await draft(target);
    const a = await approve(d.row.id);
    return { ...d, ...a };
  };
  const pay = async (value: number, payrollId = original.id) => {
    const row = await payrollRow(payrollId);
    const body = {
      payrollId,
      version: row.version,
      amountCents: value,
      paidOn: singaporeToday(),
      method: 'cash',
      reference: 'Independent actual-payment service test',
      idempotencyKey: randomUUID(),
    };
    const result = await f.operationsCommand(f.admin, 'payment.create', body);
    return { result, body };
  };
  const reverse = async (id: string) => {
    const [row] = await db()
      .select()
      .from(hrPayment)
      .where(eq(hrPayment.id, id));
    assert.ok(row);
    const body = {
      id,
      version: row.version,
      occurredOn: singaporeToday(),
      reason: 'Synthetic exact original-payment reversal',
      idempotencyKey: randomUUID(),
    };
    const result = await f.operationsCommand(f.admin, 'payment.reverse', body);
    return { result, body };
  };
  const refund = async (caseId: string, value: number) => {
    const state = (await adjustmentDetail(caseId)).currentSettlement;
    assert.equal(typeof state.version, 'number');
    const body = {
      caseId,
      lineageVersion: state.version!,
      amountCents: value,
      occurredOn: singaporeToday(),
      method: 'cash' as const,
      reference: 'Synthetic actual employee return',
      reason: 'Independent cash return test',
      idempotencyKey: randomUUID(),
    };
    const result = (await adjustment(
      f.admin,
      'cashReturn.create',
      body
    )) as PayrollAdjustmentMutationResult;
    return { result, body };
  };
  const advanceRow = async () => {
    assert.ok(advanceId);
    const [row] = await db()
      .select()
      .from(hrAdvance)
      .where(eq(hrAdvance.id, advanceId));
    assert.ok(row);
    return row;
  };
  return {
    ...f,
    original,
    intent,
    amount,
    startOn,
    endOn,
    advanceId,
    payrollRow,
    originalDetail,
    adjustmentDetail,
    originalState,
    newIntent,
    draft,
    approve,
    revalue,
    pay,
    reverse,
    refund,
    advanceRow,
    adjustment,
    adjustmentGet,
    windows,
    windowsGet,
  };
}

export function assertSettlement(
  value: PayrollAdjustmentOriginal['currentSettlement'],
  expected: {
    E: number;
    A?: number;
    N: number;
    P: number;
    R: number;
    B?: number;
  }
) {
  assert.equal(value.availability, 'available');
  assert.equal(value.earnedCents, expected.E);
  assert.equal(value.settledAdvanceCents, expected.A ?? 0);
  assert.equal(value.targetNetCents, expected.E - (expected.A ?? 0));
  assert.equal(value.netCashCents, expected.N);
  assert.equal(value.payableCents, expected.P);
  assert.equal(value.recoverableCents, expected.R);
  assert.equal(value.bankReservedCents, expected.B ?? 0);
  assert.equal(value.availableToPayCents, expected.P - (expected.B ?? 0));
  assert.equal(
    value.targetNetCents,
    value.netCashCents! + value.payableCents! - value.recoverableCents!
  );
  assert.equal(Math.min(value.payableCents!, value.recoverableCents!), 0);
}
