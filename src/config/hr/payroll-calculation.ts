/** Client-safe, explicit monetary arithmetic. These types do not assert statutory eligibility. */
export interface PayrollFraction {
  numerator: number;
  denominator: number;
}
export interface PayrollExactFraction {
  /** Decimal integer strings preserve exact values beyond JavaScript's safe integer range. */
  numerator: string;
  denominator: string;
}
export type PayrollRounding = 'half_up' | 'down' | 'up';
export type PayrollQuantityUnit =
  | 'minute'
  | 'hour'
  | 'day'
  | 'occurrence'
  | 'period';
export interface PayrollQuantityRow {
  sourceKey: string;
  quantity: PayrollFraction;
}
/** One component has one unit, currency and frozen rate; aggregate before rounding. */
export interface PayrollMoneyComponent {
  key: string;
  label: string;
  type: 'earning' | 'deduction';
  unit: PayrollQuantityUnit;
  rate: {
    currency: string;
    minorUnits: number;
    per: PayrollFraction;
  };
  rounding: PayrollRounding;
  quantities: PayrollQuantityRow[];
}
export interface PayrollAmountInput {
  currency: string;
  components: PayrollMoneyComponent[];
  /** Existing, separately reserved advance allocations; never counted again as a line. */
  allocatedCents: number;
}
export interface PayrollCalculatedLine {
  key: string;
  label: string;
  type: 'earning' | 'deduction';
  unit: PayrollQuantityUnit;
  sourceKeys: string[];
  quantity: PayrollExactFraction;
  rate: PayrollMoneyComponent['rate'];
  rounding: PayrollRounding;
  exactMinorUnits: PayrollExactFraction;
  amountCents: number;
}
export interface PayrollAmountResult {
  currency: string;
  lines: PayrollCalculatedLine[];
  grossCents: number;
  otherDeductionsCents: number;
  allocatedCents: number;
  netCents: number;
}
export interface PayrollCoverageInterval {
  startMinute: number;
  endMinute: number;
}
export interface PayrollUnpaidInterval extends PayrollCoverageInterval {
  sourceKey: string;
}
export interface PayrollDeductionCoverageDay {
  date: string;
  /** Approved, explicitly eligible charged leave intervals, resolved by the service. */
  unpaid: PayrollUnpaidInterval[];
  /** Explicitly configured absence intervals, never inferred here from missing attendance. */
  absence: PayrollCoverageInterval[];
}
export interface PayrollDeductionSlice extends PayrollCoverageInterval {
  kind: 'unpaid_leave' | 'absence';
  sourceKey: string | null;
}
export interface PayrollDeductionDayResult {
  date: string;
  unpaidMinutes: number;
  originalAbsenceMinutes: number;
  absenceMinutes: number;
  overlapRemovedMinutes: number;
  totalDeductibleMinutes: number;
  slices: PayrollDeductionSlice[];
}

export type PayrollWorkBucket =
  | 'normal'
  | 'early_ot'
  | 'late_ot'
  | 'rest_day'
  | 'public_holiday';
export type PayrollWorkBuckets = Record<PayrollWorkBucket, number>;
export type PayrollAdjustmentDateOrder = 'earliest_first' | 'latest_first';
/** Reconstructed approved actual-date slice, not a copy of a whole business-day bucket. */
export interface PayrollTimeSlice extends PayrollCoverageInterval {
  date: string;
  sourceKey: string;
  timesheetId: string;
  siteId: string;
  buckets: PayrollWorkBuckets;
}
export interface PayrollTimeAllocationInput {
  businessDate: string;
  order: PayrollAdjustmentDateOrder;
  before: PayrollWorkBuckets;
  remaining: PayrollWorkBuckets;
  slices: PayrollTimeSlice[];
}
export interface PayrollAllocatedTimeSlice extends PayrollTimeSlice {
  remaining: PayrollWorkBuckets;
  deducted: PayrollWorkBuckets;
}
export interface PayrollTimeAllocationResult {
  businessDate: string;
  order: PayrollAdjustmentDateOrder;
  before: PayrollWorkBuckets;
  remaining: PayrollWorkBuckets;
  deducted: PayrollWorkBuckets;
  /** All actual dates are retained; selecting a payroll month happens after this complete allocation. */
  slices: PayrollAllocatedTimeSlice[];
}
