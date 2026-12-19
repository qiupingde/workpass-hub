/** Client-safe M1 contracts. Coverage is company-local minutes; optional funding
 * has its own explicit unit and must not be converted through dailyMinutes. */
import type { AppLocale } from '@/config/locale';

import type { LeaveDayExplanation } from './holiday-observances';
import type {
  LeaveEligibility,
  LeaveEligibilityCode,
} from './leave-eligibility';
import type {
  EntitlementAccountSummary,
  EntitlementFundingDefinition,
  LeaveFundingProjection,
} from './leave-entitlements';

export type LeaveType = 'annual' | 'sick' | 'unpaid' | 'other';
export type LeaveUnit = 'day' | 'half_day' | 'hours';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export interface LeaveApproverRule {
  kind: 'users' | 'hr' | 'foreman' | 'roles' | 'positions';
  roleIds?: string[];
  positionIds?: string[];
  userIds?: string[];
}
export interface LeaveWorkflowStep {
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  mode: 'all' | 'any';
  approvers: LeaveApproverRule;
}
export type LeaveApplicantField =
  | 'personId'
  | 'role'
  | 'departmentId'
  | 'positionId'
  | 'groupId'
  | 'customRoleId';
export interface LeaveApplicantConditions {
  mode: 'all' | 'any';
  rules: Array<{ field: LeaveApplicantField; values: string[] }>;
}
/** Loaded exclusively from company-scoped authoritative records. */
export interface LeaveApplicantFacts {
  personId: string;
  role: string[];
  departmentId: string[];
  positionId: string[];
  groupId: string[];
  customRoleId: string[];
}
export interface LeaveWorkflowMatch {
  routeIndex: number; // 1-based priority
  routeName: string;
  routeNameTranslations?: Partial<Record<AppLocale, string>>;
  fallback: boolean;
  mode: 'all' | 'any';
  conditions: Array<{
    field: string;
    values: string[];
    actual: string[];
    matched: boolean;
  }>;
}
export interface LeaveWorkflowPreview {
  match?: LeaveWorkflowMatch;
  stages: LeaveApprovalStageDto[];
  blockers: string[];
  canSubmit: boolean;
}
export interface LeaveWorkflowTemplate {
  id: string;
  version: number;
  name: string;
  description: string;
  definition: LeaveWorkflowDefinition;
}
export interface LeaveWorkflowOptions {
  roles: Array<{ id: string; name: string }>;
  departments: Array<{
    id: string;
    name: string;
    nameTranslations?: Partial<Record<AppLocale, string>>;
  }>;
  positions: Array<{
    id: string;
    name: string;
    nameTranslations?: Partial<Record<AppLocale, string>>;
  }>;
  groups: Array<{
    id: string;
    name: string;
    nameTranslations?: Partial<Record<AppLocale, string>>;
  }>;
  customRoles: Array<{ id: string; name: string }>;
}
export interface LeaveWorkflowRoute {
  applicant?: LeaveApplicantConditions;
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  leaveTypes: LeaveType[]; // empty means all types
  minMinutes?: number;
  maxMinutes?: number;
  steps: LeaveWorkflowStep[];
}
export interface LeaveWorkflowDefinition {
  templateOrigin?: { id: string; version: number };
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  routes: LeaveWorkflowRoute[]; // first match wins; last route must be unconditional
}
export interface LeavePolicyDefinition {
  /** Draft-only until the roster release is fully enabled. Missing means fixed. */
  calculation?: {
    mode: 'roster';
    publicHolidays: 'exclude' | 'include';
    breaks: 'exclude';
    restDays: 'exclude';
    halfDay: 'disabled' | 'paid_minutes';
    /** Draft only: cross-year execution remains blocked until lifecycle support exists. */
    yearAttribution?: 'natural_date' | 'business_date' | null;
  } | null;
  /** Omitted for existing aggregate-minute policies and frozen requests. */
  funding?: EntitlementFundingDefinition;
  code: string;
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  eligibility?: LeaveEligibility;
  /** Omitted on old versions retains their historical unrestricted annual grant. */
  annualGrantStrategy?: 'full_year_coverage' | 'legacy_unrestricted';
  /** Frozen when submitted; missing on legacy policies means no proof requirement. */
  medicalEvidence?: {
    requiredBeforeFinalApproval: boolean;
    dueDaysAfterStart?: number;
  };
  leaveType: LeaveType;
  dailyMinutes: number;
  dayStartTime: string; // contiguous paid interval; no implied lunch deduction
  workWeek: number[]; // ISO weekday: Monday=1 ... Sunday=7
  entitlementMode: 'manual' | 'annual' | 'monthly';
  annualGrantMinutes: number;
  monthlyAccrualMinutes: number;
  allowNegative: boolean;
  /** Missing on historical policies means ordinary quota accounting. */
  quotaMode?: 'unlimited';
  allowedUnits: LeaveUnit[];
}

/** Display follows the explicit server policy; missing legacy mode stays AM/PM. */
export function leaveHalfLabelKey(
  mode: string | null | undefined,
  half: 'am' | 'pm'
) {
  return mode === 'roster'
    ? half === 'am'
      ? 'rosterFirstHalf'
      : 'rosterSecondHalf'
    : half === 'am'
      ? 'half.am'
      : 'half.pm';
}
export interface LeaveVersioned<T> {
  id: string;
  key: string;
  revision: number;
  version: number;
  status: 'draft' | 'published';
  isCurrent: boolean;
  definition: T;
  /** Advisory for the linked employee on asOf; requested dates are always rechecked. */
  availability?: { asOf: string; reasons: LeaveEligibilityCode[] };
}
export interface LeaveCalendarDefinition {
  timezone: string;
  holidays: string[];
  workingDates: string[];
  /** Omitted on update preserves current value; explicit null requests removal. */
  observanceComponentKey?: string | null;
}
export interface LeaveManagementConfiguration {
  managed: boolean;
  canManage: boolean;
  /** Only exposed by the isolated test gates; never a production switch. */
  rosterPolicyPublishTestOnly?: boolean;
  rosterYearCandidateTestOnly?: boolean;
  canReview: boolean;
  /** Advisory UI capability; correction endpoints still enforce permissions. */
  canPreparePayrollCorrection?: boolean;
  personId: string | null;
  policies: LeaveVersioned<LeavePolicyDefinition>[];
  workflows: LeaveVersioned<LeaveWorkflowDefinition>[];
  workflowOptions?: LeaveWorkflowOptions;
  workflowTemplates?: LeaveWorkflowTemplate[];
  people: Array<{ id: string; name: string; personnelCode?: string }>;
  approvers: Array<{
    userId: string;
    name: string;
    role: string;
    personnelCode?: string | null;
  }>;
  calendar: LeaveCalendarDefinition & { version: number };
  limits: {
    maxCalendarDays: number;
    maxSteps: number;
    maxApproversPerStep: number;
  };
}
export interface LeaveApplicationInput {
  /** Echo the exact managed preview; old callers are allowed only on untouched personal dates. */
  previewFingerprint?: string;
  /** Optional for legacy callers; required by the service for lot-funded submits. */
  fundingFingerprint?: string;
  leaveType: LeaveType;
  startOn: string;
  endOn: string;
  policyId?: string;
  unit?: LeaveUnit;
  halfDay?: 'am' | 'pm';
  startTime?: string;
  endTime?: string;
}
export interface LeaveSegmentDto {
  date: string;
  /** Present for roster-v2 only: the originating scheduled business date. */
  businessDate?: string;
  startMinute: number;
  endMinute: number;
  chargeMinutes: number;
}
export interface LeaveApprovalStageDto {
  index: number;
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  mode: 'all' | 'any';
  approvers: Array<{
    userId: string;
    name: string;
    decision: 'pending' | 'approved' | 'rejected';
    reason?: string;
    decidedAt?: number;
  }>;
  status: 'waiting' | 'current' | 'completed' | 'stopped';
}
export interface LeavePreview {
  /** Absent on historical fixed-v1 responses. */
  calculationMode?: 'fixed' | 'roster';
  quotaMode?: 'unlimited';
  medicalEvidence?: { requiredBeforeFinalApproval: boolean; dueOn?: string };
  /** Advisory only: final approval remains protected by the payroll guard. */
  payrollProtected?: boolean;
  /** Advisory: requested dates extend beyond a known employment end. */
  employmentEndConflict?: boolean;
  workflowMatch?: LeaveWorkflowMatch;
  previewFingerprint?: string;
  dayExplanations?: LeaveDayExplanation[];
  funding?: LeaveFundingProjection;
  managed: boolean;
  canSubmit: boolean;
  blockers: string[];
  /** Stable codes point to blocker positions; old clients may ignore this field. */
  eligibilityBlockers?: Array<{ index: number; code: string }>;
  /** Codes for non-eligibility blockers, indexed into blockers for compatibility. */
  blockerCodes?: Array<{ index: number; code: string }>;
  policyId?: string;
  policyName?: string;
  policyNameTranslations?: Partial<Record<AppLocale, string>>;
  policyRevision?: number;
  workflowId?: string;
  workflowName?: string;
  workflowNameTranslations?: Partial<Record<AppLocale, string>>;
  workflowRevision?: number;
  routeName?: string;
  durationMinutes: number;
  dailyMinutes?: number;
  year?: number;
  segments: LeaveSegmentDto[];
  availableMinutes?: number;
  /** Advisory annual allocation for a cross-year roster preview. */
  yearBreakdown?: Array<{
    year: number;
    chargeMinutes: number;
    availableMinutes: number;
  }>;
  stages: LeaveApprovalStageDto[];
}
export interface LeaveBalanceDto {
  calculationMode?: 'roster';
  /** For unlimited policies availableMinutes is a compatibility placeholder, not a limit. */
  quotaMode?: 'unlimited';
  closedToAccountId?: string | null;
  personId: string;
  personName: string;
  policyId: string;
  policyKey: string;
  policyName: string;
  policyNameTranslations?: Partial<Record<AppLocale, string>>;
  policyCode: string;
  year: number;
  dailyMinutes: number;
  grantedMinutes: number;
  accruedMinutes: number;
  adjustedMinutes: number;
  reservedMinutes: number;
  usedMinutes: number;
  accrualDueMinutes: number; // applied atomically on submission or explicit accrual
  availableMinutes: number; // includes accrualDueMinutes
  version: number;
  ledger: Array<{
    id: string;
    kind: string;
    minutes: number;
    reason: string;
    requestId: string | null;
    createdAt: number;
  }>;
}
export interface LeaveBalances {
  fundingAccounts?: EntitlementAccountSummary[];
  year: number;
  personId: string;
  items: LeaveBalanceDto[];
  canManage: boolean;
}
export interface LeaveCalendar {
  month: string;
  timezone: string;
  teams?: Array<{
    id: string;
    name: string;
    nameTranslations?: Partial<Record<AppLocale, string>>;
  }>;
  items: Array<{
    id: string;
    calculationMode?: 'roster';
    personId: string;
    personName: string;
    /** Omitted with policyName when masked: the viewer may only see "on leave". */
    leaveType?: LeaveType;
    policyName?: string;
    policyNameTranslations?: Partial<Record<AppLocale, string>>;
    masked?: true;
    startOn: string;
    endOn: string;
    status: LeaveStatus;
    unit?: LeaveUnit;
    durationMinutes?: number;
    segments: LeaveSegmentDto[];
    /** Present only for a team filter; dates are restricted to membership on each day. */
    teamVisibleDates?: string[];
  }>;
}
export interface ManagedLeaveListFields {
  /** The frozen fixed-mode workflow is damaged; actions are disabled. */
  snapshotIssue?: boolean;
  calculationMode?: 'roster';
  segments?: LeaveSegmentDto[];
  medicalEvidence?: { requiredBeforeFinalApproval: boolean; dueOn?: string };
  /** Present only for the owner or the current reviewer while pending. */
  medicalEvidenceStatus?: 'received' | 'missing' | 'overdue';
  workflowMatch?: LeaveWorkflowMatch;
  workflowName?: string;
  workflowNameTranslations?: Partial<Record<AppLocale, string>>;
  routeName?: string;
  /** Frozen at submission; absent on older requests. */
  dayExplanations?: LeaveDayExplanation[];
  funding?: LeaveFundingProjection;
  revocation?: {
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    canOpen: boolean;
  };
  canRequestRevocation?: boolean;
  managed?: boolean;
  policyId?: string;
  policyName?: string;
  policyNameTranslations?: Partial<Record<AppLocale, string>>;
  durationMinutes?: number;
  dailyMinutes?: number;
  unit?: LeaveUnit;
  currentStep?: number; // 1-based display index
  stepCount?: number;
  workflowRevision?: number;
  policyRevision?: number;
  stages?: LeaveApprovalStageDto[];
}
/** A conflict link is not authorization to read the target's full details. */
export interface LeaveAttendanceConflictRecord {
  recordType: 'leave' | 'timesheet';
  id: string;
  personId: string;
  personName: string;
  status: string;
  version: number;
  startOn: string;
  endOn: string;
  /** Half-open local minute intervals. Null bounds mean unknown/whole-day. */
  intervals: Array<{
    date: string;
    startMinute: number | null;
    endMinute: number | null;
  }>;
  canOpenRecord: boolean;
  /** Present only for readable leave. Use this scope for exact-id GET. */
  detailScope?: 'mine' | 'review';
  /** Medical category/policy names are omitted when full leave is not readable. */
  leaveType?: LeaveType;
  policyName?: string;
  unit?: LeaveUnit;
  durationMinutes?: number;
  /** Detailed work quantities/site are omitted when full time is not readable. */
  normalMinutes?: number;
  otMinutes?: number;
  siteId?: string;
  siteName?: string;
}
export interface LeaveAttendanceConflicts {
  source: LeaveAttendanceConflictRecord;
  items: LeaveAttendanceConflictRecord[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  checkedAt: number;
}
export interface TimesheetActionCapabilities {
  canEdit: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  canReject: boolean;
  canVoid: boolean;
}
export type LeaveManagementCommand =
  | {
      action: 'workflow.save';
      data: {
        id?: string;
        version?: number;
        definition: LeaveWorkflowDefinition;
        idempotencyKey: string;
      };
    }
  | {
      action: 'workflow.publish';
      data: { id: string; version: number; idempotencyKey: string };
    }
  | {
      action: 'policy.save';
      data: {
        id?: string;
        version?: number;
        definition: LeavePolicyDefinition;
        idempotencyKey: string;
      };
    }
  | {
      action: 'policy.publish';
      data: { id: string; version: number; idempotencyKey: string };
    }
  | {
      action: 'calendar.save';
      data: {
        version: number;
        definition: LeaveCalendarDefinition;
        idempotencyKey: string;
      };
    }
  | {
      action: 'entitlement.adjust';
      data: {
        personId: string;
        policyId: string;
        year: number;
        version: number;
        mode?: 'adjust' | 'accrue';
        minutes?: number;
        reason: string;
        idempotencyKey: string;
      };
    };
/** GET /api/hr/leave-management?companyId=&view=configuration|balances|calendar|preview|conflicts
 * balances: year, optional personId (admin/hr only); calendar: month=YYYY-MM, optional leaveType;
 * preview: LeaveApplicationInput fields. POST: {companyId,...LeaveManagementCommand}.
 * conflicts: sourceType=leave|timesheet, sourceId, page=1, pageSize=20 (maximum 50).
 * Returns only approved opposite-type conflicts, using the approval guard predicate.
 * Exact detail lookup: /mobile/leave?companyId&scope=mine|review&id (existing list
 * envelope), or /mobile/timesheets?companyId&id (list envelope; no implicit month
 * filter with id). Both retain their normal authorization. Time items additionally
 * include TimesheetActionCapabilities; writes still recheck scope and version.
 * Existing /api/hr/mobile/leave keeps submit/review/cancel. Submit data extends
 * LeaveApplicationInput with reason and idempotencyKey; review/cancel remain unchanged.
 * Command success always contains {id:string}; consumers refresh server projections.
 */
