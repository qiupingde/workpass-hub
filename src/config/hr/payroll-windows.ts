/** M3B1 V2: explicit company rules for regular date windows, not statutory defaults. */
import type {
  PayrollExactFraction,
  PayrollRounding,
} from './payroll-calculation';
import type {
  PayrollSettlementAction,
  PayrollSettlementAdvanceCandidate,
  PayrollSettlementAllocation,
  PayrollSettlementCalculationVersion,
  PayrollSettlementCommandData,
  PayrollSettlementConfiguration,
  PayrollSettlementDetail,
  PayrollSettlementIntent,
  PayrollSettlementIssue,
  PayrollSettlementLine,
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
  PayrollSettlementPayment,
  PayrollSettlementPerson,
  PayrollSettlementPreview,
  PayrollSettlementPublication,
  PayrollSettlementQuantityCandidate,
  PayrollSettlementScope,
  PayrollSettlementSourceRow,
  PayrollSettlementStatus,
  PayrollSettlementSummary,
  PayrollSettlementTimeProvenance,
  PayrollSettlementTimeSlice,
} from './payroll-settlement';

export interface PayrollWindowInput {
  kind: 'regular';
  startOn: string;
  endOn: string;
  postingMonth: string;
  /** Explicit plan, never evidence of an actual payment. */
  scheduledPayOn: string;
  fixedAllowancePosting: 'month_end';
}

export interface PayrollWindowPeriod {
  kind:
    | 'legacy_month'
    | 'source_month'
    | 'regular_window'
    | 'adjustment_payable';
  /** Null for an old month or a new, unpersisted preview. Never a fabricated legacy ID. */
  windowId: string | null;
  startOn: string;
  endOn: string;
  postingMonth: string;
  scheduledPayOn: string | null;
  naturalMonths: string[];
  timezone: string;
  fixedAllowancePosting: 'month_end' | null;
}

export interface PayrollWindowsIntent extends Omit<
  PayrollSettlementIntent,
  'period'
> {
  window: PayrollWindowInput;
}

export interface PayrollWindowRounding {
  basis: 'monthly_component_cumulative';
  naturalMonth: string;
  componentKey: string;
  rounding: PayrollRounding;
  disclosure: 'complete' | 'current_only';
  /** Management only. Cumulative cents may exceed a single payroll's limit; use Long. */
  prior: {
    exactMinorUnits: PayrollExactFraction;
    roundedCents: number;
  } | null;
  current: {
    exactMinorUnits: PayrollExactFraction;
    standaloneRoundedCents: number;
    allocatedCents: number;
    /** Signed rounding effect only. It is not a negative wage or a recovery balance. */
    roundingAdjustmentCents: number;
  };
  /** Always null for employee projection, even when some other windows are published. */
  cumulative: {
    exactMinorUnits: PayrollExactFraction;
    roundedCents: number;
  } | null;
  allocationId: string | null;
}

export type PayrollWindowsLine = PayrollSettlementLine & {
  windowRounding: PayrollWindowRounding | null;
};

export interface PayrollWindowRoundingAllocation {
  id: string;
  kind: 'allocation' | 'reversal';
  payrollId: string;
  lineId: string;
  createdAt: number;
  /** A reversal retains the original positive allocation evidence; kind gives the direction. */
  reversesId: string | null;
  rounding: PayrollWindowRounding;
}

export interface PayrollWindowDeferredAllowance {
  statementId: string;
  code: string;
  label: string;
  occurrenceKey: string;
  naturalMonth: string;
  reasonCode: 'payroll_fixed_allowance_waits_month_end';
  canOpenRecord: boolean;
}

export interface PayrollWindowsSummary extends Omit<
  PayrollSettlementSummary,
  'period'
> {
  representation: 'payroll_windows_v2';
  settlementRepresentation?: 'adjustments_v3' | 'published_financial_v4';
  period: PayrollWindowPeriod;
}

export interface PayrollWindowsDetail extends Omit<
  PayrollSettlementDetail,
  'period' | 'periodDetails' | 'intent' | 'settlementRepresentation'
> {
  representation: 'payroll_windows_v2';
  settlementRepresentation?: 'adjustments_v3' | 'published_financial_v4';
  period: PayrollWindowPeriod;
  /** Management only; period.kind discriminates old-month versus window intent. */
  intent: PayrollWindowsIntent | PayrollSettlementIntent | null;
  adjustmentCaseId?: string | null;
  adjustmentSettlement?:
    | import('./payroll-adjustments').PayrollAdjustmentSettlement
    | null;
  canRevalue?: boolean;
  /** Advisory only; the printable endpoint independently rechecks access and publication. */
  canPrintEmployeePayslip?: boolean;
  canPrintPublishedPayslipAsManager?: boolean;
  publishedFinancialSnapshot?:
    | import('@/modules/hr/payroll-adjustments/public-financial').PublishedFinancialSnapshot
    | null;
  canPublishFinancialSnapshot?: boolean;
  roundingAllocationCount: number;
  deferredAllowanceCount: number;
  voidBlockerCodes: string[];
}

export interface PayrollWindowsPreview extends Omit<
  PayrollSettlementPreview,
  'period' | 'lines'
> {
  representation: 'payroll_windows_v2';
  settlementRepresentation?: 'adjustments_v3';
  period: PayrollWindowPeriod;
  lines: PayrollSettlementPage<PayrollWindowsLine>;
  deferredAllowances: PayrollSettlementPage<PayrollWindowDeferredAllowance>;
  /** Source fingerprint also binds this basis; this field is not a separate authorization token. */
  roundingBasisFingerprint: string;
}

export interface PayrollWindowsConfiguration extends Omit<
  PayrollSettlementConfiguration,
  'limits'
> {
  representation: 'payroll_windows_v2';
  settlementRepresentation?: 'adjustments_v3';
  supportedKinds: ['regular'];
  allowancePosting: ['month_end'];
  limits: PayrollSettlementConfiguration['limits'] & {
    maxNaturalMonths: 3;
    /** 31 × 100,000,000. Only ledger cumulative values use this larger limit. */
    maxMonthlyComponentCents: number;
  };
}

export interface PayrollWindowsPreviewInput {
  intent: PayrollWindowsIntent;
  payrollId?: string;
  expectedVersion?: number;
  expectedSourceFingerprint?: string;
  linePage?: number;
  sourcePage?: number;
  deferredPage?: number;
  pageSize?: number;
}

export interface PayrollWindowsCommandData extends Pick<
  PayrollSettlementCommandData,
  | 'approve'
  | 'void'
  | 'voidAndReopen'
  | 'publication.publish'
  | 'publication.withdraw'
  | 'acknowledge'
> {
  preview: PayrollWindowsPreviewInput;
  'draft.create': {
    intent: PayrollWindowsIntent;
    expectedSourceFingerprint: string;
    expectedIntentFingerprint: string;
    idempotencyKey: string;
  };
  'draft.refresh': {
    id: string;
    version: number;
    intent: PayrollWindowsIntent;
    expectedSourceFingerprint: string;
    expectedIntentFingerprint: string;
    idempotencyKey: string;
  };
}
export type PayrollWindowsAction = keyof PayrollWindowsCommandData;
export type PayrollWindowsCommand = {
  [K in PayrollWindowsAction]: {
    companyId: string;
    action: K;
    data: PayrollWindowsCommandData[K];
  };
}[PayrollWindowsAction];
export type PayrollWindowsCommandResult = {
  [K in PayrollWindowsAction]: K extends 'preview'
    ? PayrollWindowsPreview
    : PayrollSettlementMutationResult;
};

/** Explicit V2 endpoint. Old publication/ack/receipt payloads keep their original meaning. */
export type PayrollWindowsQuery = { companyId: string } & (
  | { view: 'configuration' }
  | {
      view: 'people';
      search?: string;
      id?: string;
      page?: number;
      pageSize?: number;
    }
  | {
      view: 'payrolls';
      scope: PayrollSettlementScope;
      personId?: string;
      postingMonth?: string;
      coverageMonth?: string;
      status?: PayrollSettlementStatus;
      page?: number;
      pageSize?: number;
    }
  | { view: 'payroll'; scope: PayrollSettlementScope; id: string }
  | {
      view: 'quantityCandidates';
      personId: string;
      startOn: string;
      endOn: string;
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
        | 'payments'
        | 'roundingAllocations'
        | 'deferredAllowances';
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
export interface PayrollWindowsReadResult {
  comparison: unknown;
  configuration: PayrollWindowsConfiguration;
  people: PayrollSettlementPage<PayrollSettlementPerson>;
  payrolls: PayrollSettlementPage<PayrollWindowsSummary> & {
    unsupportedLegacyCount?: number;
    settlementRepresentation?: 'published_financial_v4';
    publicVersionBasis?: 'payroll_publication_revision';
  };
  payroll: PayrollWindowsDetail;
  quantityCandidates: PayrollSettlementPage<PayrollSettlementQuantityCandidate>;
  advanceCandidates: PayrollSettlementPage<PayrollSettlementAdvanceCandidate>;
  calculations: PayrollSettlementPage<PayrollSettlementCalculationVersion>;
  lines: PayrollSettlementPage<PayrollWindowsLine>;
  sources: PayrollSettlementPage<PayrollSettlementSourceRow>;
  timeProvenances: PayrollSettlementPage<PayrollSettlementTimeProvenance>;
  timeSlices: PayrollSettlementPage<PayrollSettlementTimeSlice>;
  allocations: PayrollSettlementPage<PayrollSettlementAllocation>;
  historicalAllocations: PayrollSettlementPage<{
    id: string;
    advanceId: string;
    amountCents: number;
    adoptedAt: number;
  }> & {
    basis: 'payroll_approval_snapshot';
    settlementRepresentation: 'published_financial_v4';
  };
  payments: PayrollSettlementPage<PayrollSettlementPayment>;
  roundingAllocations: PayrollSettlementPage<PayrollWindowRoundingAllocation>;
  deferredAllowances: PayrollSettlementPage<PayrollWindowDeferredAllowance>;
  publication: PayrollSettlementPublication;
  receipt: PayrollSettlementMutationResult;
}

/** These are stable safe codes; clients must generalize unknown future codes. */
export type PayrollWindowIssueCode =
  | 'payroll_upgrade_required'
  | 'payroll_window_overlap'
  | 'payroll_window_definition_changed'
  | 'payroll_window_successor_allocation'
  | 'payroll_window_rounding_changed'
  | 'payroll_window_component_capacity'
  | 'payroll_fixed_allowance_waits_month_end';

/** Keep imported public compatibility types available without inventing new receipt forms. */
export type {
  PayrollSettlementIssue,
  PayrollSettlementMutationResult,
  PayrollSettlementAction,
};
