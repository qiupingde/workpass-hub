/** Company-defined limits for canonical timesheet minutes, never legal defaults. */
export type WorkLimitStage = 'save' | 'submit' | 'approve';
export type WorkLimitMetric = 'work_minutes' | 'overtime_minutes';
export type WorkLimitWindow = 'day' | 'week' | 'month';
export type WorkLimitMode = 'warn' | 'block';
export type WorkLimitTimeStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'void';

export interface WorkLimitRule {
  window: WorkLimitWindow;
  metric: WorkLimitMetric;
  maxMinutes: number;
  mode: WorkLimitMode;
}

export interface WorkLimitPolicySpec {
  enforcementStage: WorkLimitStage;
  /** Sunday = 0. Required explicitly; no locale-dependent week boundary. */
  weekStartsOn: number;
  rules: WorkLimitRule[];
}

export interface WorkLimitTimeSnapshot {
  id: string;
  personId: string;
  date: string;
  normalMinutes: number;
  otMinutes: number;
  status: WorkLimitTimeStatus;
}

export interface WorkLimitTimeChange {
  before?: WorkLimitTimeSnapshot | null;
  after?: WorkLimitTimeSnapshot | null;
}

export interface WorkLimitDateWindow {
  /** Inclusive business dates; overnight inputs are split before this layer. */
  startDate: string;
  endDate: string;
}

export interface WorkLimitWindowDelta
  extends WorkLimitRule, WorkLimitDateWindow {
  personId: string;
  previousContributionMinutes: number;
  proposedContributionMinutes: number;
  deltaMinutes: number;
}

export interface WorkLimitWindowAssessment {
  previousMinutes: number;
  proposedMinutes: number;
  overByMinutes: number;
  worsening: boolean;
  /** An existing overage with zero/negative delta is allowed, but remains visible. */
  outcome: 'allowed' | 'warning' | 'blocked';
}

export const WORK_LIMIT_BOUNDS = {
  maxRules: 6,
  maxChanges: 10,
  maxMinutesPerDay: 1440,
} as const;

/** The original endpoint still executes the operation and checks its permissions. */
export type WorkLimitOperationAction =
  | 'time.save'
  | 'time.submit'
  | 'time.approve'
  | 'batch.unit.save'
  | 'batch.unit.submit'
  | 'attendance.drafts.create';
export interface WorkLimitOperation {
  action: WorkLimitOperationAction;
  /** Original business fields, without idempotencyKey or workLimitAuthorization. */
  data: Record<string, unknown>;
}
export interface WorkLimitAuthorization {
  evaluationId: string;
  exceptionId: string;
}
/** Frozen inside the successful operation receipt, never recalculated on replay. */
export interface WorkLimitWarning {
  personId: string;
  window: WorkLimitWindow;
  metric: WorkLimitMetric;
  startDate: string;
  endDate: string;
  maxMinutes: number;
  previousMinutes: number;
  proposedMinutes: number;
  overByMinutes: number;
}
export interface WorkLimitExecutionResult {
  workLimitWarnings?: WorkLimitWarning[];
}
export interface WorkLimitPolicy {
  id: string;
  revision: number;
  version: number;
  name: string;
  status: 'draft' | 'published';
  isCurrent: boolean;
  definition: WorkLimitPolicySpec;
  createdAt: number;
  publishedAt: number | null;
}
export interface WorkLimitConfiguration {
  companyId: string;
  userId: string;
  personId: string | null;
  timezone: string;
  status: 'not_configured' | 'configured';
  policy: WorkLimitPolicy | null;
  canManage: boolean;
  canReview: boolean;
  canEvaluate: boolean;
  limits: { maxRules: number; maxChanges: number; pageSize: number };
}
export interface WorkLimitTarget {
  /** Null only in a non-persisted preview of a new manual entry. */
  timesheetId: string | null;
  personId: string;
  personName: string;
  siteId: string;
  date: string;
  beforeVersion: number | null;
  before: WorkLimitTimeSnapshot | null;
  after: WorkLimitTimeSnapshot | null;
}
export interface WorkLimitAssessment extends WorkLimitWindowAssessment {
  personId: string;
  personName: string;
  window: WorkLimitWindow;
  metric: WorkLimitMetric;
  startDate: string;
  endDate: string;
  maxMinutes: number;
  mode: WorkLimitMode;
  deltaMinutes: number;
}
export interface WorkLimitPreview {
  companyId: string;
  timezone: string;
  status: 'not_configured' | 'allowed' | 'warning' | 'blocked';
  policy: WorkLimitPolicy | null;
  countedStatuses: WorkLimitTimeStatus[];
  operation: WorkLimitOperation;
  inputFingerprint: string;
  targets: WorkLimitTarget[];
  assessments: WorkLimitAssessment[];
  /** Preview is advisory; every command rechecks current SQL state atomically. */
  evaluatedAt: number;
  canCreateEvaluation: boolean;
}
export interface WorkLimitEvaluation extends WorkLimitPreview {
  id: string;
  createdAt: number;
  sourceFingerprint: string;
  sourceCurrent: boolean;
  canRequestException: boolean;
  exceptionId: string | null;
}
export interface WorkLimitEvaluationSummary {
  id: string;
  action: WorkLimitOperationAction;
  status: WorkLimitPreview['status'];
  createdAt: number;
  requestedByName: string;
  targetCount: number;
  /** Up to three authorized people, as named in the historical evaluation. */
  people: Array<{ id: string; name: string }>;
  /** Open precise detail to check current sources and obtain action capabilities. */
  sourceCurrent: null;
}
export interface WorkLimitExceptionSummary {
  id: string;
  evaluationId: string;
  version: number;
  action: WorkLimitOperationAction;
  status: WorkLimitExceptionStatus;
  createdAt: number;
  requestedByName: string;
  targetCount: number;
  people: Array<{ id: string; name: string }>;
  sourceCurrent: null;
}
export type WorkLimitExceptionStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'consumed';
export interface WorkLimitException {
  id: string;
  version: number;
  evaluationId: string;
  status: WorkLimitExceptionStatus;
  sourceCurrent: boolean;
  requestedBy: string;
  requestedByName: string;
  reason: string;
  reviewReason: string | null;
  reviewedBy: string | null;
  createdAt: number;
  reviewedAt: number | null;
  consumedAt: number | null;
  canReview: boolean;
  canCancel: boolean;
  /** Only the original requester, with current original-operation authority. */
  canExecute: boolean;
  evaluation: WorkLimitEvaluation;
  authorization: WorkLimitAuthorization | null;
}
export interface WorkLimitUsage {
  companyId: string;
  timesheetId: string;
  personId: string;
  timezone: string;
  status: 'not_configured' | 'configured';
  policy: WorkLimitPolicy | null;
  countedStatuses: WorkLimitTimeStatus[];
  /** Current aggregate only: no source IDs, source count, site names or remarks. */
  windows: Array<{
    window: WorkLimitWindow;
    metric: WorkLimitMetric;
    startDate: string;
    endDate: string;
    maxMinutes: number;
    mode: WorkLimitMode;
    currentMinutes: number;
    overByMinutes: number;
  }>;
}
export interface WorkLimitPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface WorkLimitMutationResult {
  id: string;
  version: number;
}
export interface WorkLimitReceipt {
  found: boolean;
  action?: string;
  result?: WorkLimitMutationResult;
}
export interface WorkLimitPolicySaveInput {
  /** Editing a published ID copies a new revision; published JSON never changes. */
  id?: string;
  version?: number;
  name: string;
  definition: WorkLimitPolicySpec;
  idempotencyKey: string;
}
export interface WorkLimitPolicyPublishInput {
  id: string;
  version: number;
  /** Explicit null means no policy is currently active. */
  expectedCurrentId: string | null;
  idempotencyKey: string;
}
export interface WorkLimitPolicyDeactivateInput {
  id: string;
  version: number;
  reason: string;
  idempotencyKey: string;
}
export interface WorkLimitEvaluationInput {
  operation: WorkLimitOperation;
  idempotencyKey: string;
}
export interface WorkLimitExceptionRequestInput {
  evaluationId: string;
  reason: string;
  idempotencyKey: string;
}
export interface WorkLimitExceptionReviewInput {
  id: string;
  version: number;
  decision: 'approved' | 'rejected';
  reason: string;
  idempotencyKey: string;
}
export interface WorkLimitExceptionCancelInput {
  id: string;
  version: number;
  reason: string;
  idempotencyKey: string;
}
