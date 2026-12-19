/** M3A client-safe design contract. All money is explicit company configuration, not statutory advice. */
import type {
  PayrollCalculatedLine,
  PayrollDeductionDayResult,
  PayrollExactFraction,
  PayrollFraction,
  PayrollRounding,
} from './payroll-calculation';
import type { WorkQuantityBuckets } from './work-quantities';

export type PayrollSettlementScope = 'mine' | 'management';
export type PayrollSettlementMode = 'legacy_manual' | 'source';
export type PayrollSettlementStatus = 'draft' | 'approved' | 'void';
export type PayrollTimeBasis =
  | 'canonical'
  | 'rich_counted'
  | 'confirmed_adjusted';
export type PayrollActualDateAllocation = 'earliest_first' | 'latest_first';
export type PayrollPremiumBucket =
  | 'canonical_overtime'
  | 'early_ot'
  | 'late_ot'
  | 'rest_day'
  | 'public_holiday';

export interface PayrollSettlementPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface PayrollSettlementPeriod {
  key: string;
  startOn: string;
  endOn: string;
  timezone: string;
}
export interface PayrollSettlementPerson {
  id: string;
  name: string;
  personCode: string;
  status: string;
}
export interface PayrollSettlementIssue {
  code: string;
  severity: 'warning' | 'blocker';
  date: string | null;
  sourceId: string | null;
  lineKey: string | null;
}
export interface PayrollSettlementRate {
  currency: 'SGD';
  minorUnits: number;
  per: PayrollFraction;
  rounding: PayrollRounding;
}

/** One person has one effective policy chain. Published definitions are immutable. */
export interface PayrollSettlementPolicyDefinition {
  name: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  applicabilityNote: string;
  currency: 'SGD';
  timeBasis: PayrollTimeBasis;
  /** Required even when no adjustment currently applies; never selected by a client guess. */
  actualDateAllocation: PayrollActualDateAllocation;
  base:
    | {
        kind: 'monthly_salary';
        amountCents: number;
        proration: 'calendar_days';
        /** Employment/effective-policy days, never attendance days. */
        eligibleDays: 'confirmed_employment';
        rounding: PayrollRounding;
      }
    | {
        kind: 'normal_time';
        unit: 'minute' | 'hour';
        rate: PayrollSettlementRate;
      };
  /** Positive unmapped buckets block. A zero rate must be explicitly configured. */
  premiumRates: Array<{
    bucket: PayrollPremiumBucket;
    unit: 'minute' | 'hour';
    rate: PayrollSettlementRate;
  }>;
  /** Hourly normal pay excludes unworked time already; it cannot also deduct that time. */
  deductions:
    | { kind: 'not_applicable_to_normal_time' }
    | {
        kind: 'explicit_coverage';
        unpaidLeave: { enabled: boolean; rate: PayrollSettlementRate | null };
        absence: { enabled: boolean; rate: PayrollSettlementRate | null };
        /** Only monthly_salary + confirmed_adjusted; normal_time already pays remaining minutes. */
        normalAdjustment:
          | { kind: 'ignore_for_monthly_salary' }
          | {
              kind: 'deduct_with_rate';
              rate: PayrollSettlementRate;
            };
        unit: 'minute' | 'hour';
        overlapPriority: 'unpaid_leave_first';
      };
  /** Optional explicit roster deduction contract; omitted means unsupported. */
  rosterUnpaid?: {
    attribution: 'business_date';
    rateDate: 'business_date';
    roundingScope: 'per_request_business_date';
  };
  allowances: {
    basis: 'confirmed_statements';
    /** Original frozen fraction/rate are retained; aggregate matching components before rounding. */
    rounding: PayrollRounding;
  };
}
export interface PayrollSettlementPolicy {
  id: string;
  key: string;
  personId: string;
  personName: string;
  revision: number;
  version: number;
  status: 'draft' | 'published';
  definition: PayrollSettlementPolicyDefinition;
  latestPublishedId: string | null;
  publishedAt: number | null;
  createdAt: number;
  canEdit: boolean;
  canPublish: boolean;
}
/** Saved safe reference. No applicability notes or management examples reach employees. */
export interface PayrollSettlementPolicyReference {
  id: string;
  key: string;
  revision: number;
  name: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  appliedDates: string[];
  timeBasis: PayrollTimeBasis;
  actualDateAllocation: PayrollActualDateAllocation;
  base: PayrollSettlementPolicyDefinition['base'];
  premiumRates: PayrollSettlementPolicyDefinition['premiumRates'];
  deductions: PayrollSettlementPolicyDefinition['deductions'];
  rosterUnpaid?: PayrollSettlementPolicyDefinition['rosterUnpaid'];
}

export type PayrollSettlementSourceKind =
  | 'timesheet'
  | 'attendance_calculation'
  | 'quantity_statement'
  | 'leave'
  | 'advance'
  | 'allocation'
  | 'payroll_policy'
  | 'manual_coverage'
  | 'expense_claim';
export interface PayrollSettlementSourceReference {
  key: string;
  kind: PayrollSettlementSourceKind;
  id: string | null;
  version: number | null;
  label: string;
  businessDate: string | null;
  actualDates: string[];
  /** Current upstream permission; payroll visibility alone never grants original-record access. */
  canOpenRecord: boolean;
  leaveDetailScope?: 'mine' | 'review' | null;
}
export interface PayrollSettlementSourceRow {
  reference: PayrollSettlementSourceReference;
  adopted: boolean;
  componentKeys: string[];
  /** Approved canonical observations, not money or adjusted eligible minutes. */
  canonicalMinutes: { normal: number; overtime: number } | null;
  selectedMinutes: WorkQuantityBuckets | null;
  quantity: PayrollExactFraction | null;
  quantityUnit: 'minute' | 'hour' | 'day' | 'occurrence' | 'period' | null;
  issueCodes: string[];
}
/** Full-day bridge evidence is frozen once, even when its actual dates straddle two payroll months. */
export interface PayrollSettlementTimeProvenance {
  id: string;
  /** Stable whole-business-day identity, independent of payroll month or policy revision. */
  groupKey: string;
  /** Before/remaining/allocation order/anchor semantics. Active cross-month claims must agree. */
  wholeAllocationFingerprint: string;
  calculationId: string;
  calculationFingerprint: string;
  businessDate: string;
  timezone: string;
  completeActualDates: string[];
  completeTimesheetReferences: Array<{
    id: string;
    version: number;
    date: string;
  }>;
  basis: 'rich_counted' | 'confirmed_adjusted';
  /** C3B before may be raw or counted. It is checked against the complete frozen day. */
  adjustmentBasis: 'raw' | 'counted' | null;
  quantityStatementId: string | null;
  quantityStatementVersion: number | null;
  adjustmentPolicyId: string | null;
  allocation: PayrollActualDateAllocation;
  /** Select using businessDate, not the currently settled month's first date. */
  anchorPolicy: PayrollSettlementPolicyReference;
  fullDay: {
    raw: WorkQuantityBuckets;
    counted: WorkQuantityBuckets;
    adjustmentBefore: WorkQuantityBuckets | null;
    adjustmentRemaining: WorkQuantityBuckets | null;
    deduction: WorkQuantityBuckets;
    allocatedBefore: WorkQuantityBuckets;
    allocatedAfter: WorkQuantityBuckets;
  };
  /** References all exact policy versions used on actual dates, including a neighboring month. */
  policyReferences: PayrollSettlementPolicyReference[];
}
export interface PayrollSettlementTimeSlice {
  id: string;
  provenanceId: string;
  timesheetId: string;
  timesheetVersion: number;
  siteId: string;
  businessDate: string;
  actualDate: string;
  startMinute: number;
  endMinute: number;
  policyId: string;
  before: WorkQuantityBuckets;
  deduction: WorkQuantityBuckets;
  after: WorkQuantityBuckets;
  /** False for the complete provenance's adjacent-month slices; never charged twice. */
  includedInPeriod: boolean;
}

export type PayrollManualLineKind =
  | 'bonus'
  | 'reimbursement'
  | 'other_earning'
  | 'other_deduction';
export interface PayrollSettlementManualLine {
  key: string;
  kind: PayrollManualLineKind;
  label: string;
  labelTranslations?: Partial<
    Record<'en' | 'zh' | 'bn' | 'ms' | 'th' | 'hi' | 'my' | 'ta', string>
  >;
  amountCents: number;
  employeeExplanation: string;
  managementReason: string;
}
export interface PayrollSettlementAbsenceDay {
  date: string;
  intervals: Array<{ startMinute: number; endMinute: number }>;
  employeeExplanation: string;
  managementReason: string;
}
/** Manager-only input. Server fixes every source set; clients do not supply trusted amounts/claims. */
export interface PayrollSettlementIntent {
  personId: string;
  period: string;
  timeSelection: 'all_approved_in_period';
  /** Selected confirmed statements must completely cover any adjusted time basis used. */
  quantityStatementIds: string[];
  /** Server-validated reimbursement claim IDs; experimental and disabled by default. */
  claimRequestIds?: string[];
  absenceDays: PayrollSettlementAbsenceDay[];
  manualLines: PayrollSettlementManualLine[];
  employeeNote: string;
  managementNote: string;
}
/** Finance-safe selection projection, not the C3B manager-only statement payload. */
export interface PayrollSettlementQuantityCandidate {
  id: string;
  version: number;
  personId: string;
  startOn: string;
  endOn: string;
  confirmedAt: number;
  adjustmentCount: number;
  allowanceCount: number;
  canSelect: boolean;
  unavailableCodes: string[];
  canOpenRecord: boolean;
}
export interface PayrollSettlementTotals {
  currency: 'SGD';
  grossCents: number;
  otherDeductionsCents: number;
  allocatedCents: number;
  netCents: number;
}
export interface PayrollSettlementCalculatedLine extends Omit<
  PayrollCalculatedLine,
  'sourceKeys'
> {
  kind: 'calculated';
  /** Server-generated presentation key; manual labels remain untouched. */
  systemLabel?: 'expense_claim';
  labelTranslations?: PayrollSettlementManualLine['labelTranslations'];
  id: string;
  category:
    | 'monthly_salary'
    | 'normal_time'
    | 'premium_time'
    | 'allowance'
    | 'unpaid_leave'
    | 'absence'
    | 'normal_adjustment'
    | PayrollManualLineKind;
  actualDates: string[];
  sourceCount: number;
  policyReferences: PayrollSettlementPolicyReference[];
  employeeExplanation: string;
  /** Only management reads receive text; employee projection always returns null. */
  managementReason: string | null;
}
/** Safe old manual line, with no fabricated quantity, rate, source, or rounding provenance. */
export interface PayrollSettlementLegacyLine {
  kind: 'legacy_manual';
  id: string;
  key: string;
  label: string;
  type: 'earning' | 'deduction';
  category: 'legacy_manual';
  amountCents: number;
  unit: null;
  quantity: null;
  rate: null;
  rounding: null;
  exactMinorUnits: null;
  actualDates: [];
  sourceCount: 0;
  policyReferences: [];
  employeeExplanation: string;
  managementReason: null;
}
export type PayrollSettlementLine =
  | PayrollSettlementCalculatedLine
  | PayrollSettlementLegacyLine;
export interface PayrollSettlementCurrentPayment {
  observedAt: number;
  paidCents: number | null;
  bankReservedCents: number | null;
  outstandingCents: number | null;
  availableToPayCents: number | null;
  status: 'not_payable' | 'unpaid' | 'partially_paid' | 'paid' | 'unavailable';
  /** These capabilities never authorize an employee merely because amounts are visible. */
  canRecordPayment: boolean;
  canOpenPaymentRecords: boolean;
}
export interface PayrollSettlementLeaveBalanceBase {
  policyKey: string;
  policyName: string;
  policyNameTranslations?: Partial<
    Record<'en' | 'zh' | 'bn' | 'ms' | 'th' | 'hi' | 'my' | 'ta', string>
  >;
}
export interface PayrollSettlementLegacyLeaveBalance extends PayrollSettlementLeaveBalanceBase {
  fundingKind: 'legacy_aggregate';
  balanceId: string | null;
  accountId: null;
  year: number;
  unit: 'minute';
  ticksPerUnit: 1;
  grantedTicks: number;
  accruedTicks: number;
  adjustedTicks: number;
  reservedTicks: number;
  usedTicks: number;
  /** Posted only. Unlike the legacy live preview, this excludes unposted automatic accrual. */
  availableTicks: number;
  accrualDueTicks: number | null;
  availableIncludingAccrualDueTicks: number | null;
  accrualDueIssueCode: string | null;
  closedToAccountId: string | null;
  /** Closed legacy rows are explanatory history, never added to the receiving account balance. */
  includedInAvailable: boolean;
}
export interface PayrollSettlementLotLeaveBalance extends PayrollSettlementLeaveBalanceBase {
  fundingKind: 'entitlement_lots';
  accountId: string;
  accountVersion: number;
  year: null;
  unit: 'minute' | 'day';
  ticksPerUnit: 1 | 2;
  grantedTicks: number;
  reservedTicks: number;
  usedTicks: number;
  expiredTicks: number;
  revokedTicks: number;
  transferredOutTicks: number;
  /** Eligible posted balance on effectiveDate. Future/due-expiry amounts remain separate. */
  availableTicks: number;
  futureTicks: number;
  dueExpiryTicks: number;
  accrualDueTicks: number | null;
  accrualDueIssueCode: string | null;
  settlementDueYears: number[];
  legacyPolicyKey: string | null;
  includedInAvailable: true;
}
export type PayrollSettlementLeaveBalance =
  | PayrollSettlementLegacyLeaveBalance
  | PayrollSettlementLotLeaveBalance;
export interface PayrollSettlementLeaveSnapshot {
  asOf: number;
  effectiveDate: string;
  basis: 'posted_ledger_at_approval';
  balances: PayrollSettlementLeaveBalance[];
}
export interface PayrollSettlementAllocation {
  id: string;
  version: number;
  advanceId: string;
  amountCents: number;
  /** Null for a draft or legacy snapshot without this information. */
  adoptedAmountCents: number | null;
  adoptedAt: number | null;
  currentStatus: 'reserved' | 'settled' | 'reversed';
  observedAt: number;
  canOpenRecord: boolean;
  /** Null means no real installment schedule exists; do not invent installment numbers. */
  installment: { number: number; count: number } | null;
  canUnallocate: boolean;
}
export interface PayrollSettlementAdvanceCandidate {
  id: string;
  version: number;
  requestedOn: string;
  amountCents: number;
  allocatedCents: number;
  availableCents: number | null;
  cashEvidenceStatus: 'verified' | 'review_required';
  canSelect: boolean;
}
export interface PayrollSettlementPayment {
  id: string;
  version: number;
  kind: 'payroll_payment' | 'payroll_reversal';
  status: 'posted' | 'reversed';
  currency: 'SGD';
  amountCents: number;
  paidOn: string;
  method: string;
  reversesPaymentId: string | null;
  createdAt: number;
  /** Employee projection excludes financial free text and external/bank references. */
  managementReference: string | null;
  managementReason: string | null;
  canReverse: boolean;
}
export interface PayrollSettlementFrozenIdentity {
  companyName: string;
  personName: string;
  personCode: string;
  beneficiary: {
    id: string;
    version: number;
    accountMasked: string;
    capturedAt: number;
  } | null;
}
export interface PayrollSettlementPublication {
  id: string;
  /** Mutable publication row CAS; used by withdrawal, never by acknowledgement. */
  version: number;
  revision: number;
  /** Immutable content version; Summary.publicationVersion and ack.publicationVersion use this. */
  contentVersion: number;
  payrollId: string;
  calculationId: string;
  status: 'published' | 'withdrawn';
  publishedAt: number;
  withdrawnAt: number | null;
  acknowledgement: PayrollSettlementAcknowledgement | null;
  canAcknowledge: boolean;
  canWithdraw: boolean;
}
export interface PayrollSettlementAcknowledgement {
  id: string;
  publicationId: string;
  /** Immutable published-content version, not today's payment or payroll version. */
  publicationVersion: number;
  acknowledgedAt: number;
  meaning: 'read_only';
}
export interface PayrollSettlementSummary {
  id: string;
  version: number;
  publicVersionBasis?: 'payroll_publication_revision';
  mode: PayrollSettlementMode;
  personId: string;
  personName: string;
  /** Management list only; frozen at approval when available. */
  personCode?: string;
  period: string;
  status: PayrollSettlementStatus;
  totals: PayrollSettlementTotals;
  approvedAt: number | null;
  publicationStatus:
    | 'legacy_visible'
    | 'unpublished'
    | 'published'
    | 'withdrawn';
  publicationId: string | null;
  publicationVersion: number | null;
  publishedAt: number | null;
  acknowledgedAt: number | null;
  sourceCurrent: null;
  canOpenRecord: boolean;
}
export interface PayrollSettlementCalculationVersion {
  id: string;
  revision: number;
  createdAt: number;
  totals: PayrollSettlementTotals;
  isCurrent: boolean;
  sourceCurrent: null;
  canOpenRecord: boolean;
}
export interface PayrollSettlementDetail extends Omit<
  PayrollSettlementSummary,
  'sourceCurrent'
> {
  projection: 'employee' | 'management';
  settlementRepresentation?: 'published_financial_v4';
  sourceCurrent: boolean | null;
  calculationId: string | null;
  calculationRevision: number | null;
  sourceFingerprint: string | null;
  periodDetails: PayrollSettlementPeriod;
  frozenIdentity: PayrollSettlementFrozenIdentity | null;
  leaveSnapshot: PayrollSettlementLeaveSnapshot | null;
  allocationCount: number;
  paymentCount: number | null;
  paymentCountAsOf?: number | null;
  publishedFinancialSnapshot?:
    | import('@/modules/hr/payroll-adjustments/public-financial').PublishedFinancialSnapshot
    | null;
  currentPayment: PayrollSettlementCurrentPayment;
  publication: PayrollSettlementPublication | null;
  employeeNote: string;
  managementNote: string | null;
  intent: PayrollSettlementIntent | null;
  replacesPayrollId: string | null;
  replacedByPayrollId: string | null;
  lineCount: number;
  sourceCount: number;
  provenanceCount: number;
  sliceCount: number;
  issueCodes: string[];
  canRefresh: boolean;
  canApprove: boolean;
  canAllocate: boolean;
  canVoid: boolean;
  canVoidAndReopen: boolean;
  canPublish: boolean;
  canReadSources: boolean;
}
/** Point-in-time advisory, independent of saved financial sources. */
export interface PayrollUnapprovedTimeSummary {
  draft: number;
  submitted: number;
  rejected: number;
  other: number;
}
/** Advisory counts are permission scoped and are not included in payroll totals. */
export interface PayrollPendingSourceAdvisory {
  visiblePendingLeave: number;
  submittedClaimsInMonths: number | null;
}
export interface PayrollSettlementPreview {
  status: 'ready' | 'blocked';
  personId: string;
  period: PayrollSettlementPeriod;
  sourceFingerprint: string;
  intentFingerprint: string;
  sourceCurrent: true;
  unapprovedTime?: PayrollUnapprovedTimeSummary | null;
  pendingSources?: PayrollPendingSourceAdvisory | null;
  /** Null when required source/rate is unknown. Never substitute zero totals. */
  totals: PayrollSettlementTotals | null;
  lines: PayrollSettlementPage<PayrollSettlementLine>;
  sources: PayrollSettlementPage<PayrollSettlementSourceRow>;
  provenanceCount: number;
  sliceCount: number;
  deductionCoverage: PayrollDeductionDayResult[];
  issues: PayrollSettlementIssue[];
  canCreate: boolean;
}
export interface PayrollSettlementConfiguration {
  canViewProjectTimeReadiness?: boolean;
  canTranslateManualLabels?: boolean;
  personId: string | null;
  timezone: string;
  currency: 'SGD';
  canReadMine: boolean;
  canReadManagement: boolean;
  canManagePolicies: boolean;
  canCreate: boolean;
  canApprove: boolean;
  canPublish: boolean;
  canRecordPayment: boolean;
  canSelectExpenseClaims?: boolean;
  limits: {
    maxPeriodDays: number;
    maxSources: number;
    maxLines: number;
    maxManualLines: number;
    maxAbsenceIntervals: number;
    maxPageSize: number;
    maxAmountCents: number;
  };
}

export interface PayrollSettlementPreviewInput {
  intent: PayrollSettlementIntent;
  /** Existing draft allocations participate; new preview has none. */
  payrollId?: string;
  expectedVersion?: number;
  expectedSourceFingerprint?: string;
  linePage?: number;
  sourcePage?: number;
  pageSize?: number;
}
export interface PayrollSettlementCommandData {
  'policy.test': { definition: PayrollSettlementPolicyDefinition };
  'policy.save': {
    id?: string;
    version?: number;
    personId: string;
    definition: PayrollSettlementPolicyDefinition;
    idempotencyKey: string;
  };
  'policy.publish': {
    id: string;
    version: number;
    expectedLatestPublishedId: string | null;
    confirmedApplicable: true;
    idempotencyKey: string;
  };
  preview: PayrollSettlementPreviewInput;
  'draft.create': {
    intent: PayrollSettlementIntent;
    expectedSourceFingerprint: string;
    expectedIntentFingerprint: string;
    idempotencyKey: string;
  };
  'draft.refresh': {
    id: string;
    version: number;
    intent: PayrollSettlementIntent;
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
  void: { id: string; version: number; reason: string; idempotencyKey: string };
  voidAndReopen: {
    id: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  'publication.publish': {
    id: string;
    version: number;
    calculationId: string;
    expectedLatestPublicationId: string | null;
    confirmedRelease: true;
    idempotencyKey: string;
  };
  'publication.withdraw': {
    publicationId: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  acknowledge: {
    publicationId: string;
    publicationVersion: number;
    acknowledgedRead: true;
    idempotencyKey: string;
  };
}
export type PayrollSettlementAction = keyof PayrollSettlementCommandData;
export type PayrollSettlementCommand = {
  [K in PayrollSettlementAction]: {
    companyId: string;
    action: K;
    data: PayrollSettlementCommandData[K];
  };
}[PayrollSettlementAction];
/** Minimal fixed receipt. It contains no payroll amount or confidential note. */
export interface PayrollSettlementMutationResult {
  entity: 'policy' | 'payroll' | 'publication' | 'acknowledgement';
  id: string;
  version: number;
  payrollId: string | null;
  reopenedPayrollId: string | null;
}
export interface PayrollSettlementCommandResult {
  /** Structure/mode validation only. Actual policy amounts require a real payroll preview. */
  'policy.test': { valid: boolean; issues: PayrollSettlementIssue[] };
  'policy.save': PayrollSettlementMutationResult;
  'policy.publish': PayrollSettlementMutationResult;
  preview: PayrollSettlementPreview;
  'draft.create': PayrollSettlementMutationResult;
  'draft.refresh': PayrollSettlementMutationResult;
  approve: PayrollSettlementMutationResult;
  void: PayrollSettlementMutationResult;
  voidAndReopen: PayrollSettlementMutationResult;
  'publication.publish': PayrollSettlementMutationResult;
  'publication.withdraw': PayrollSettlementMutationResult;
  acknowledge: PayrollSettlementMutationResult;
}

/** GET /api/hr/payroll-settlement. Exact history does not require a current month or source success. */
export type PayrollSettlementQuery = { companyId: string } & (
  | { view: 'configuration' }
  | {
      view: 'batchCandidates';
      startOn: string;
      endOn: string;
      page?: number;
      pageSize?: number;
    }
  | {
      view: 'people';
      page?: number;
      pageSize?: number;
      search?: string;
      id?: string;
    }
  | { view: 'policies'; personId: string; page?: number; pageSize?: number }
  | { view: 'policy'; id: string }
  | {
      view: 'claimCandidates';
      personId: string;
      locale?: string;
      page?: number;
      pageSize?: number;
    }
  | {
      view: 'advanceCandidates';
      personId: string;
      payrollId: string;
      page?: number;
      pageSize?: number;
    }
  | {
      view: 'quantityCandidates';
      personId: string;
      period: string;
      page?: number;
      pageSize?: number;
    }
  | {
      view: 'payrolls';
      scope: PayrollSettlementScope;
      personId?: string;
      period?: string;
      status?: PayrollSettlementStatus;
      page?: number;
      pageSize?: number;
    }
  | { view: 'payroll'; scope: PayrollSettlementScope; id: string }
  | {
      view: 'calculations';
      scope: 'management';
      id: string;
      page?: number;
      pageSize?: number;
    }
  | {
      view:
        | 'lines'
        | 'sources'
        | 'timeProvenances'
        | 'timeSlices'
        | 'allocations'
        | 'payments';
      scope: PayrollSettlementScope;
      id: string;
      calculationId?: string;
      lineId?: string;
      provenanceId?: string;
      page?: number;
      pageSize?: number;
    }
  | { view: 'publication'; scope: PayrollSettlementScope; id: string }
  | { view: 'receipt'; requestKey: string }
);
/** Advisory facts only: not an eligibility decision or permission to create a batch. */
export interface PayrollBatchCandidate extends PayrollSettlementPerson {
  overlappingEmploymentCount: number;
  unknownEndedEmploymentCount: number;
  overlappingPayrollCount: number;
  unapprovedTimesheetCount: number;
}
export interface PayrollBatchCandidates extends PayrollSettlementPage<PayrollBatchCandidate> {
  advisoryOnly: true;
  startOn: string;
  endOn: string;
}
export interface PayrollSettlementReadResult {
  configuration: PayrollSettlementConfiguration;
  batchCandidates: PayrollBatchCandidates;
  people: PayrollSettlementPage<PayrollSettlementPerson>;
  policies: PayrollSettlementPage<PayrollSettlementPolicy>;
  policy: PayrollSettlementPolicy;
  advanceCandidates: PayrollSettlementPage<PayrollSettlementAdvanceCandidate>;
  quantityCandidates: PayrollSettlementPage<PayrollSettlementQuantityCandidate>;
  claimCandidates: PayrollSettlementPage<{
    id: string;
    version: number;
    amountCents: number;
    currency: string;
    display: { nameResolution: { text: string } };
  }>;
  payrolls: PayrollSettlementPage<PayrollSettlementSummary>;
  payroll: PayrollSettlementDetail;
  calculations: PayrollSettlementPage<PayrollSettlementCalculationVersion>;
  lines: PayrollSettlementPage<PayrollSettlementLine>;
  sources: PayrollSettlementPage<PayrollSettlementSourceRow>;
  timeProvenances: PayrollSettlementPage<PayrollSettlementTimeProvenance>;
  timeSlices: PayrollSettlementPage<PayrollSettlementTimeSlice>;
  allocations: PayrollSettlementPage<PayrollSettlementAllocation>;
  payments: PayrollSettlementPage<PayrollSettlementPayment>;
  publication: PayrollSettlementPublication;
  receipt: PayrollSettlementMutationResult;
}
