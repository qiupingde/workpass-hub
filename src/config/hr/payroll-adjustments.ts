/** M3B2: immutable rate revaluation and real same-original settlement; no statutory defaults. */
import type {
  PayrollExactFraction,
  PayrollFraction,
  PayrollRounding,
} from './payroll-calculation';
import type {
  PayrollSettlementPage,
  PayrollSettlementPerson,
  PayrollSettlementSourceRow,
} from './payroll-settlement';
import type { PayrollWindowPeriod } from './payroll-windows';

export type PayrollAdjustmentScope = 'mine' | 'management';
export type PayrollAdjustmentStatus = 'draft' | 'approved' | 'cancelled';
export interface PayrollAdjustmentEffect {
  direction: 'payable' | 'recoverable' | 'none';
  amountCents: number;
  currency: 'SGD';
}
export interface PayrollAdjustmentRate {
  minorUnits: number;
  per: PayrollFraction;
  rounding: PayrollRounding;
}
/** Original immutable line IDs. Intervals cannot overlap for the same line. */
export interface PayrollAdjustmentRateChange {
  originalLineId: string;
  effectiveFrom: string;
  effectiveUntil: string;
  rate: PayrollAdjustmentRate;
  employeeExplanation: string;
}
export interface PayrollAdjustmentIntent {
  kind: 'revaluation';
  originalPayrollId: string;
  postingMonth: string;
  scheduledPayOn: string;
  rateChanges: PayrollAdjustmentRateChange[];
  employeeNote: string;
  managementReason: string;
}
export interface PayrollAdjustmentSettlement {
  availability: 'available' | 'unavailable';
  observedAt: number;
  /** Unavailable always means ALL numeric fields are null; no hidden-case metadata. */
  earnedCents: number | null;
  settledAdvanceCents: number | null;
  targetNetCents: number | null;
  paidCents: number | null;
  returnedCents: number | null;
  netCashCents: number | null;
  payableCents: number | null;
  bankReservedCents: number | null;
  availableToPayCents: number | null;
  recoverableCents: number | null;
  version: number | null;
  canRecordReturn: boolean;
}
export interface PayrollAdjustmentOriginal {
  id: string;
  version: number;
  person: PayrollSettlementPerson;
  period: PayrollWindowPeriod;
  currency: 'SGD';
  frozenGrossCents: number;
  frozenDeductionsCents: number;
  frozenAdvanceCents: number;
  frozenNetCents: number;
  sourceFingerprint: string;
  lineageVersion: number;
  currentSettlement: PayrollAdjustmentSettlement;
  canRevalue: boolean;
  blockerCodes: string[];
}
export interface PayrollAdjustmentLine {
  id: string;
  originalLineId: string;
  label: string;
  type: 'earning' | 'deduction';
  category: string;
  actualDates: string[];
  quantity: PayrollExactFraction;
  unit: 'minute' | 'hour' | 'day' | 'occurrence' | 'period';
  rate: PayrollAdjustmentRate | null;
  rateSegments: Array<{
    actualDates: string[];
    quantity: PayrollExactFraction;
    rate: PayrollAdjustmentRate;
  }>;
  effect: PayrollAdjustmentEffect;
  /** Management valuation only; both null on employee reads. */
  beforeCents: number | null;
  targetCents: number | null;
  employeeExplanation: string;
  sourceCount: number;
}
export interface PayrollAdjustmentPublication {
  id: string;
  version: number;
  revision: number;
  contentVersion: string;
  status: 'published' | 'withdrawn';
  publishedAt: number;
  withdrawnAt: number | null;
  acknowledgement: {
    id: string;
    acknowledgedAt: number;
    meaning: 'read_only';
  } | null;
  canAcknowledge: boolean;
  canWithdraw: boolean;
}
export interface PayrollAdjustmentSummary {
  representation: 'payroll_adjustments_v3';
  id: string;
  version: number;
  kind: 'revaluation';
  status: PayrollAdjustmentStatus;
  person: PayrollSettlementPerson;
  startOn: string;
  endOn: string;
  timezone: string;
  postingMonth: string;
  scheduledPayOn: string;
  effect: PayrollAdjustmentEffect;
  createdAt: number;
  approvedAt: number | null;
  publication: PayrollAdjustmentPublication | null;
}
export interface PayrollAdjustmentDetail extends PayrollAdjustmentSummary {
  originalPayroll: { id: string; canOpenRecord: boolean } | null;
  calculationId: string;
  calculationRevision: number;
  sourceFingerprint: string;
  intentFingerprint: string;
  intent: PayrollAdjustmentIntent | null;
  employeeNote: string;
  managementReason: string | null;
  lineCount: number;
  sourceCount: number;
  currentSettlement: PayrollAdjustmentSettlement;
  payablePayroll: {
    id: string;
    version: number;
    availableToPayCents: number;
    bankReservedCents: number;
  } | null;
  canRefresh: boolean;
  canApprove: boolean;
  canCancel: boolean;
  canPublish: boolean;
  blockerCodes: string[];
}
export interface PayrollAdjustmentPreview {
  representation: 'payroll_adjustments_v3';
  status: 'ready' | 'blocked';
  original: PayrollAdjustmentOriginal;
  intent: PayrollAdjustmentIntent;
  sourceFingerprint: string;
  intentFingerprint: string;
  effect: PayrollAdjustmentEffect;
  beforeEarnedCents: number;
  targetEarnedCents: number;
  targetNetCents: number;
  payableCreatedCents: number;
  payableReleasedCents: number;
  recoveryCreatedCents: number;
  recoveryReleasedCents: number;
  lines: PayrollSettlementPage<PayrollAdjustmentLine>;
  sources: PayrollSettlementPage<PayrollSettlementSourceRow>;
  blockerCodes: string[];
  canCreate: boolean;
}
export interface PayrollAdjustmentCashReturn {
  id: string;
  version: number;
  caseId: string;
  kind: 'cash_return' | 'cash_return_reversal';
  amountCents: number;
  occurredOn: string;
  method: 'cash' | 'bank_transfer' | 'other';
  reference: string;
  reason: string;
  status: 'posted' | 'reversed';
  reversesId: string | null;
  canReverse: boolean;
}
export interface PayrollAdjustmentConfiguration {
  representation: 'payroll_adjustments_v3';
  supportedKinds: ['revaluation'];
  canReadManagement: boolean;
  canCreate: boolean;
  canApprove: boolean;
  canRecordReturn: boolean;
  canReadMine: boolean;
  limits: {
    maxLines: number;
    maxSources: number;
    maxPageSize: number;
    maxAmountCents: number;
    maxRateChanges: number;
  };
}
export interface PayrollAdjustmentMutationResult {
  entity: 'adjustment' | 'publication' | 'acknowledgement' | 'cash_return';
  id: string;
  version: number;
  caseId: string;
}
export interface PayrollAdjustmentCommandData {
  'leaveSource.draft.create': {
    intent: { kind: 'late_leave'; requestId: string };
    expectedSourceFingerprint: string;
    reason: string;
    idempotencyKey: string;
  };
  'leaveSource.approve': {
    id: string;
    version: number;
    expectedSourceFingerprint: string;
    reason: string;
    idempotencyKey: string;
  };
  'leaveSource.draft.cancel': {
    id: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  'cashReturn.source.create': {
    postingId: string;
    lineageVersion: number;
    amountCents: number;
    occurredOn: string;
    method: 'cash' | 'bank_transfer' | 'other';
    reference: string;
    reason: string;
    idempotencyKey: string;
  };
  'cashReturn.source.reverse': {
    id: string;
    version: number;
    lineageVersion: number;
    occurredOn: string;
    reason: string;
    idempotencyKey: string;
  };
  preview: {
    intent: PayrollAdjustmentIntent;
    caseId?: string;
    expectedVersion?: number;
    expectedSourceFingerprint?: string;
    linePage?: number;
    sourcePage?: number;
    pageSize?: number;
  };
  'draft.create': {
    intent: PayrollAdjustmentIntent;
    expectedSourceFingerprint: string;
    expectedIntentFingerprint: string;
    idempotencyKey: string;
  };
  'draft.refresh': {
    id: string;
    version: number;
    intent: PayrollAdjustmentIntent;
    expectedSourceFingerprint: string;
    expectedIntentFingerprint: string;
    idempotencyKey: string;
  };
  approve: {
    id: string;
    version: number;
    calculationId: string;
    expectedSourceFingerprint: string;
    reason: string;
    idempotencyKey: string;
  };
  cancel: {
    id: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  'publication.publish': {
    id: string;
    version: number;
    calculationId: string;
    idempotencyKey: string;
  };
  'publication.withdraw': {
    id: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  acknowledge: {
    id: string;
    version: number;
    caseId: string;
    contentVersion: string;
    idempotencyKey: string;
  };
  'cashReturn.create': {
    caseId: string;
    lineageVersion: number;
    amountCents: number;
    occurredOn: string;
    method: 'cash' | 'bank_transfer' | 'other';
    reference: string;
    reason: string;
    idempotencyKey: string;
  };
  'cashReturn.reverse': {
    id: string;
    version: number;
    lineageVersion: number;
    occurredOn: string;
    reason: string;
    idempotencyKey: string;
  };
}
export type PayrollAdjustmentAction = keyof PayrollAdjustmentCommandData;
export type PayrollAdjustmentCommand = {
  [K in PayrollAdjustmentAction]: {
    companyId: string;
    action: K;
    data: PayrollAdjustmentCommandData[K];
  };
}[PayrollAdjustmentAction];
export type PayrollAdjustmentCommandResult = {
  [K in PayrollAdjustmentAction]: K extends 'preview'
    ? PayrollAdjustmentPreview
    : PayrollAdjustmentMutationResult;
};
type PageInput = { page?: number; pageSize?: number };
export type PayrollAdjustmentQuery = { companyId: string } & (
  | { view: 'configuration' }
  | ({ view: 'originals'; personId?: string; search?: string } & PageInput)
  | { view: 'original'; id: string }
  | ({ view: 'originalLines'; id: string; originalLineId?: string } & PageInput)
  | ({
      view: 'cases';
      scope: PayrollAdjustmentScope;
      personId?: string;
      originalPayrollId?: string;
      postingMonth?: string;
      status?: PayrollAdjustmentStatus;
    } & PageInput)
  | { view: 'case'; scope: PayrollAdjustmentScope; id: string }
  | ({
      view: 'lines' | 'sources' | 'publications' | 'cashReturns';
      scope: PayrollAdjustmentScope;
      id: string;
      calculationId?: string;
    } & PageInput)
  | { view: 'receipt'; idempotencyKey: string }
);
export interface PayrollAdjustmentQueryResult {
  configuration: PayrollAdjustmentConfiguration;
  originals: PayrollSettlementPage<PayrollAdjustmentOriginal>;
  original: PayrollAdjustmentOriginal;
  originalLines: PayrollSettlementPage<PayrollAdjustmentLine>;
  cases: PayrollSettlementPage<PayrollAdjustmentSummary>;
  case: PayrollAdjustmentDetail;
  lines: PayrollSettlementPage<PayrollAdjustmentLine>;
  sources: PayrollSettlementPage<PayrollSettlementSourceRow>;
  publications: PayrollSettlementPage<PayrollAdjustmentPublication>;
  cashReturns: PayrollSettlementPage<PayrollAdjustmentCashReturn>;
  receipt: PayrollAdjustmentMutationResult;
}
