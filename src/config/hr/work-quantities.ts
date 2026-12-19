/** C3B client-safe contracts. Quantities never rewrite canonical time or imply payroll adoption. */
export type WorkQuantityBucket =
  | 'normal'
  | 'early_ot'
  | 'late_ot'
  | 'rest_day'
  | 'public_holiday';
export type WorkQuantityBuckets = Record<WorkQuantityBucket, number>;
export type WorkQuantityMetric =
  | 'late_arrival'
  | 'early_departure'
  | 'work'
  | 'overtime'
  | 'public_holiday';
export interface WorkQuantityRichMetrics {
  buckets: WorkQuantityBuckets;
  lateArrivalMinutes: number;
  earlyDepartureMinutes: number;
}
export interface WorkQuantityFraction {
  numerator: number;
  denominator: number;
}
export interface WorkQuantityPeriod {
  startOn: string;
  endOn: string;
}
/** Actual-calendar-date approved canonical totals, including eligible manual time. */
export interface WorkQuantitySourceDay {
  date: string;
  normalMinutes: number;
  overtimeMinutes: number;
  timesheetIds: string[];
  sites: Array<{
    siteId: string;
    normalMinutes: number;
    overtimeMinutes: number;
    timesheetIds: string[];
  }>;
}
/** A calculation/business-day is evaluated exactly once, never once per generated slice. */
export interface WorkQuantitySourceRichDay {
  businessDate: string;
  calculationId: string;
  actualDates: string[];
  timesheetIds: string[];
  status: 'verified' | 'unavailable';
  reasonCodes: string[];
  raw: WorkQuantityRichMetrics | null;
  counted: WorkQuantityRichMetrics | null;
}
/** Verified complete real session, not a timesheet-row counter. */
export interface WorkQuantitySourceSession {
  key: string;
  businessDate: string;
  siteId: string;
  actualDates: string[];
  timesheetIds: string[];
  approvedMinutes: number;
}
export interface WorkQuantitySources {
  period: WorkQuantityPeriod;
  days: WorkQuantitySourceDay[];
  richDays: WorkQuantitySourceRichDay[];
  sessions: WorkQuantitySourceSession[];
  /** Incomplete detailed evidence never becomes a zero minute/occurrence assertion. */
  reasonCodes: string[];
}
export interface WorkQuantityAdjustmentStep {
  id: string;
  kind: 'segment' | 'offset';
  sourceMetric: WorkQuantityMetric;
  thresholdMinutes: number;
  excludeThreshold: boolean;
  segmentMinutes: number;
  segmentMode: 'completed' | 'started';
  deductMinutesPerSegment: number;
  maximumDeductionMinutes: number | null;
  /** Ordered distinct buckets. Never decrement below zero or invent another target. */
  targetOrder: WorkQuantityBucket[];
}
export interface WorkQuantityAdjustmentExample {
  name: string;
  input: WorkQuantityRichMetrics;
  expectedRemaining: WorkQuantityBuckets;
  expectedDeductedMinutes: number;
  expectedUnappliedMinutes: number;
}
export interface WorkQuantityAdjustmentDefinition {
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  applicabilityNote: string;
  basis: 'raw' | 'counted';
  steps: WorkQuantityAdjustmentStep[];
  examples: WorkQuantityAdjustmentExample[];
}
export type WorkQuantityAllowanceMeasurement =
  | 'canonical_work'
  | 'canonical_overtime'
  | 'adjusted_eligible';
export type WorkQuantityAllowanceUnit =
  | 'occurrence'
  | 'day'
  | 'hour'
  | 'fixed_period';
export interface WorkQuantityRate {
  currency: string;
  minorUnits: number;
  /** Explicit rate per quantity unit; no conversion or monetary rounding in C3B. */
  per: WorkQuantityFraction;
}
export interface WorkQuantityAllowanceDefinition {
  code: string;
  name: string;
  nameTranslations?: Partial<
    Record<'en' | 'zh' | 'bn' | 'ms' | 'th' | 'hi' | 'my' | 'ta', string>
  >;
  effectiveFrom: string;
  effectiveUntil: string | null;
  applicabilityNote: string;
  measurement: WorkQuantityAllowanceMeasurement;
  unit: WorkQuantityAllowanceUnit;
  occurrence: 'calendar_date' | 'attendance_session';
  perSite: boolean;
  minimumMinutes: number;
  dayMode: 'whole' | 'proportional';
  dailyMinutes: number;
  /** fixed_period requires an explicitly complete calendar month. */
  fixedPeriod: 'calendar_month';
  proration: 'calendar_days' | 'qualified_days';
  /** Per occurrence/day line; fixed month applies across its version-split rows. Not a resettable range budget. */
  maximumQuantity: WorkQuantityFraction | null;
  /** Same group conflicts unless all participating definitions explicitly allow stacking. */
  stackingGroup: string;
  allowStacking: boolean;
  rate: WorkQuantityRate;
  examples: WorkQuantityAllowanceExample[];
}
export interface WorkQuantityAllowanceExample {
  name: string;
  sources: WorkQuantitySources;
  expectedQuantity: WorkQuantityFraction;
}
export type WorkQuantityPolicyKind = 'adjustment' | 'allowance';
export interface WorkQuantityPolicy<T> {
  id: string;
  key: string;
  revision: number;
  version: number;
  status: 'draft' | 'published';
  /** Administrative metadata; selection stops from deactivatedFrom, not retroactively. */
  retiredAt: number | null;
  deactivatedFrom: string | null;
  definition: T;
  createdAt: number;
  publishedAt: number | null;
  /** Read-time chain CAS metadata; API policies include it, pure fixtures may omit it. */
  latestPublishedId?: string | null;
}
export type WorkQuantityAdjustmentPolicy =
  WorkQuantityPolicy<WorkQuantityAdjustmentDefinition>;
export type WorkQuantityAllowancePolicy =
  WorkQuantityPolicy<WorkQuantityAllowanceDefinition>;
export interface WorkQuantityTrace {
  code: string;
  ruleId: string;
  date: string;
  inputMinutes?: number;
  segmentCount?: number;
  requestedMinutes?: number;
  appliedMinutes?: number;
  unappliedMinutes?: number;
  bucket?: WorkQuantityBucket;
}
export interface WorkQuantityAdjustmentResult {
  policyId: string;
  businessDate: string;
  calculationId: string;
  timesheetIds: string[];
  before: WorkQuantityBuckets;
  remaining: WorkQuantityBuckets;
  deductedMinutes: number;
  unappliedMinutes: number;
  trace: WorkQuantityTrace[];
}
export interface WorkQuantityAllowanceResult {
  policyId: string;
  code: string;
  name: string;
  nameTranslations?: WorkQuantityAllowanceDefinition['nameTranslations'];
  date: string;
  occurrenceKey: string;
  timesheetIds: string[];
  unit: WorkQuantityAllowanceUnit;
  quantity: WorkQuantityFraction;
  rate: WorkQuantityRate | null;
  rateVisibility: 'provided' | 'withheld' | 'unavailable';
  amountStatus: 'not_calculated';
  amountMinorUnits: null;
}
export interface WorkQuantityIssue {
  code: string;
  date: string | null;
  policyId: string | null;
}
export interface WorkQuantityExampleEvaluation {
  name: string;
  passed: boolean;
  expected: {
    remaining?: WorkQuantityBuckets;
    deductedMinutes?: number;
    unappliedMinutes?: number;
    quantity?: WorkQuantityFraction;
  };
  actual: WorkQuantityExampleEvaluation['expected'];
  issues: WorkQuantityIssue[];
}
export interface WorkQuantityPolicyTestResult {
  valid: boolean;
  issues: WorkQuantityIssue[];
  examples: WorkQuantityExampleEvaluation[];
}
/** Pure math inputs; the backend resolves published occurrence-date versions and verifies sources. */
export interface WorkQuantityCalculationInput {
  sources: WorkQuantitySources;
  adjustmentPolicies: WorkQuantityAdjustmentPolicy[];
  allowancePolicies: WorkQuantityAllowancePolicy[];
}
export interface WorkQuantityCalculationResult {
  adjustments: WorkQuantityAdjustmentResult[];
  allowances: WorkQuantityAllowanceResult[];
  blockers: WorkQuantityIssue[];
  warnings: WorkQuantityIssue[];
}
export interface WorkQuantitySourceReference {
  type: 'timesheet' | 'attendance_calculation';
  id: string;
  date: string;
  version: number | null;
  canOpen: boolean;
}
/** Frozen explanatory fields only; never applicability notes or management examples. */
export interface WorkQuantityPolicyReference {
  kind: WorkQuantityPolicyKind;
  id: string;
  key: string;
  revision: number;
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  basis?: 'raw' | 'counted';
  steps?: WorkQuantityAdjustmentStep[];
  allowance?: Pick<
    WorkQuantityAllowanceDefinition,
    | 'measurement'
    | 'unit'
    | 'occurrence'
    | 'perSite'
    | 'minimumMinutes'
    | 'dayMode'
    | 'dailyMinutes'
    | 'fixedPeriod'
    | 'proration'
    | 'maximumQuantity'
    | 'stackingGroup'
    | 'allowStacking'
  >;
}
export interface WorkQuantityPreviewInput {
  personId: string;
  startOn: string;
  endOn: string;
  /** Omitted/all keeps the original combined interpretation. Frozen on creation. */
  mode?: 'all' | 'allowance_only';
}
export interface WorkQuantityPreview extends WorkQuantityCalculationResult {
  /** Allowance-only cannot authorize payroll work-minute adjustments. Old snapshots omit this. */
  mode?: 'all' | 'allowance_only';
  personId: string;
  personName: string;
  period: WorkQuantityPeriod;
  timezone: string;
  status: 'ready' | 'blocked' | 'not_configured';
  sourceFingerprint: string;
  sourceReferences: WorkQuantitySourceReference[];
  policyReferences: WorkQuantityPolicyReference[];
  sources: WorkQuantitySources;
  sourceCurrent: true;
  canCreate: boolean;
  canonicalTimeChanged: false;
  payrollAdoption: 'not_implemented';
}
export type WorkQuantityStatementStatus =
  | 'draft'
  | 'confirmed'
  | 'cancelled'
  | 'superseded';
export interface WorkQuantityStatementSummary {
  id: string;
  version: number;
  personId: string;
  personName: string;
  startOn: string;
  endOn: string;
  status: WorkQuantityStatementStatus;
  createdAt: number;
  confirmedAt: number | null;
  sourceCurrent: null;
  canOpen: boolean;
}
export interface WorkQuantityStatement extends Omit<
  WorkQuantityStatementSummary,
  'sourceCurrent'
> {
  sourceCurrent: boolean;
  createdByName: string;
  confirmedByName: string | null;
  replacesId: string | null;
  replacedById: string | null;
  reason: string | null;
  preview: Omit<WorkQuantityPreview, 'sourceCurrent' | 'canCreate'> & {
    sourceCurrent: boolean;
    canCreate: false;
  };
  canConfirm: boolean;
  canCancel: boolean;
  canReplace: boolean;
  canReadCompleteSources: boolean;
  canReadRates: boolean;
}
export interface WorkQuantityPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface WorkQuantityPerson {
  id: string;
  name: string;
  personCode: string;
}
export interface WorkQuantityConfiguration {
  canManage: boolean;
  canConfirm: boolean;
  canReadTeam: boolean;
  personId: string | null;
  timezone: string;
  status: 'configured' | 'not_configured';
  unsupported: ['public_holiday_entitlement_credit', 'payroll_adoption'];
  limits: {
    maxPeriodDays: number;
    maxSources: number;
    maxLines: number;
    maxSteps: number;
    maxExamples: number;
    maxPageSize: number;
  };
}
export type WorkQuantityAction =
  | 'policy.test'
  | 'adjustmentPolicy.save'
  | 'adjustmentPolicy.publish'
  | 'adjustmentPolicy.deactivate'
  | 'allowancePolicy.save'
  | 'allowancePolicy.publish'
  | 'allowancePolicy.deactivate'
  | 'preview'
  | 'statement.create'
  | 'statement.confirm'
  | 'statement.cancel'
  | 'statement.replace';
export interface WorkQuantityMutationResult {
  id: string;
  version: number;
}
