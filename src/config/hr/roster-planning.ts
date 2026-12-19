/** Client-safe C3C contract. Forecasts are plans, never attendance or payroll. */
import type { RosterSelection, RosterSourceRef } from './roster';
import type {
  ScheduleCalendarDay,
  ScheduleDayRule,
  SchedulePage,
} from './scheduling';
import type {
  WorkLimitMetric,
  WorkLimitStage,
  WorkLimitTimeStatus,
  WorkLimitWindow,
} from './work-limits';

export const ROSTER_PLANNING_LIMITS = {
  maxRangeDays: 31,
  maxPeople: 100,
  maxDemands: 200,
  maxSlots: 1000,
  maxRequiredSkills: 8,
  maxPageSize: 50,
  maxSearchBytes: 160,
  maxSearchNodes: 100000,
  maxDomainChecks: 2000000,
} as const;
export type PlanningPage<T> = SchedulePage<T>;
export type PlanningOutcome =
  | 'not_generated'
  | 'feasible'
  | 'infeasible'
  | 'search_exhausted'
  | 'invalid_input';
export type PlanningRunStatus =
  | 'draft'
  | 'generated'
  | 'reviewed'
  | 'published'
  | 'cancelled';
export interface PlanningIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  personId: string | null;
  businessDate: string | null;
  demandId: string | null;
}
export interface PlanningConfiguration {
  companyId: string;
  userId: string;
  personId: string | null;
  timezone: string;
  canManage: boolean;
  canReadTeam: boolean;
  measurementBasis: 'local_clock_minutes';
  limits: typeof ROSTER_PLANNING_LIMITS;
}
export interface PlanningSkill {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'inactive';
  version: number;
  canEdit: boolean;
}
export interface PlanningQualification {
  id: string;
  personId: string;
  personName: string;
  skillId: string;
  skillName: string;
  startOn: string;
  endOn: string | null;
  status: 'active' | 'revoked';
  reason: string;
  version: number;
  canEdit: boolean;
  canRevoke: boolean;
}
/** All limits are explicit company choices. null disables that particular limit. */
export interface PlanningProfileDefinition {
  minRestMinutes: number;
  maxConsecutiveDays: number | null;
  maxNetMinutesPerDay: number | null;
  maxNetMinutesPerWeek: number | null;
  maxNetMinutesPerMonth: number | null;
  weekStartsOn: number; // Sunday=0 ... Saturday=6
  applicabilityNote: string;
}
export interface PlanningProfile {
  id: string;
  key: string;
  name: string;
  revision: number;
  version: number;
  status: 'draft' | 'published';
  definition: PlanningProfileDefinition;
  latestPublishedId: string | null;
  publishedAt: number | null;
  canEdit: boolean;
  canPublish: boolean;
}
export interface PlanningCandidate {
  id: string;
  personName: string;
  personCode: string;
}
export interface PlanningSite {
  id: string;
  name: string;
}
export interface PlanningShift {
  id: string;
  code: string;
  name: string;
  revision: number;
  validFrom: string | null;
  validUntil: string | null;
}
export interface PlanningDemand {
  id: string; // stable client UUID, unique within the run
  businessDate: string;
  siteId: string;
  shiftId: string; // exact immutable published shift
  requiredSkillIds: string[]; // all required, not alternatives
  headcount: number;
}
export interface PlanningRunSummary {
  id: string;
  name: string;
  startOn: string;
  endOn: string;
  status: PlanningRunStatus;
  outcome: PlanningOutcome;
  version: number;
  inputRevision: number;
  peopleCount: number;
  demandCount: number;
  slotCount: number;
  selectionHash: string;
  capturedAt: number;
  createdAt: number;
  generatedAt: number | null;
  reviewedAt: number | null;
  publishedAt: number | null;
  planId: string | null;
  sourceCurrent: boolean | null; // list null; exact detail rechecks
  canEdit: boolean;
  canGenerate: boolean;
  canReview: boolean;
  canPublish: boolean;
  canCancel: boolean;
}
export interface PlanningRun extends PlanningRunSummary {
  demandLabels?: Record<
    string,
    {
      siteName: string;
      shiftName: string;
      shiftRevision: number;
      skillNames: string[];
    }
  >;
  profile: PlanningProfile;
  demands: PlanningDemand[];
  people: PlanningCandidate[]; // frozen set, bounded at maxPeople, manager only
  reason: string;
  reviewReason: string | null;
  sourceFingerprint: string | null;
  manifestHash: string | null;
  solverVersion: string | null;
  searchNodes: number;
  domainChecks: number;
  issues: PlanningIssue[];
  counts: { fixed: number; proposed: number; unfilled: number };
}
export interface PlanningChoice {
  id: string;
  demandId: string;
  slot: number;
  personId: string;
  personName: string;
  businessDate: string;
  siteId: string;
  siteName: string;
  shiftId: string;
  shiftName: string;
  shiftRevision: number;
  effectiveRule: ScheduleDayRule;
  kind: 'fixed' | 'proposed';
  source: RosterSourceRef | null;
  planItemId: string | null;
  currentLifecycle: 'staged' | 'active' | 'replaced' | 'withdrawn' | null;
  currentlySelected: boolean | null;
  canOpenRecord: boolean;
}
export interface PlanningForecastDay {
  /** Current forecasts only. Saved plans never acquire today's unrecorded classification. */
  calendar?: ScheduleCalendarDay;
  date: string; // actual local date after splitting overnight work
  plannedNetMinutes: number | null;
  status: 'known' | 'unknown' | 'outside_scope';
  issueCodes: string[];
}
export interface PlanningForecastWindow {
  window: WorkLimitWindow;
  startOn: string;
  endOn: string;
  plannedNetMinutes: number | null;
  maximumNetMinutes: number | null;
  overByMinutes: number | null;
  complete: boolean;
}
export interface PlanningActualUsage {
  observedAt: number; // current reference read, even beside a saved planned snapshot
  status: 'available' | 'not_configured' | 'withheld';
  policyId: string | null;
  policyRevision: number | null;
  enforcementStage: WorkLimitStage | null;
  countedStatuses: WorkLimitTimeStatus[];
  windows: Array<{
    window: WorkLimitWindow;
    metric: WorkLimitMetric;
    startOn: string;
    endOn: string;
    actualMinutes: number;
    maximumMinutes: number;
  }>;
}
export interface PlanningForecast {
  personId: string;
  personName: string;
  startOn: string;
  endOn: string;
  timezone: string;
  measurementBasis: 'local_clock_minutes';
  snapshot: boolean;
  sourceCurrent: boolean | null;
  plannedNetMinutes: number | null;
  plannedOvertime: 'not_inferred';
  days: PlanningForecastDay[];
  windows: PlanningForecastWindow[];
  actualUsage: PlanningActualUsage; // independent reference, never added to planned
  issues: PlanningIssue[];
}
/** Safe single-person projection, including withdrawn/replaced historical choices. */
export interface PlanningPublishedRunSummary {
  id: string;
  name: string;
  personId: string;
  personName: string;
  startOn: string;
  endOn: string;
  publishedAt: number;
  planId: string;
  canOpenPlan: boolean;
}
export interface PlanningPublishedRun extends PlanningPublishedRunSummary {
  profileReference?: {
    id: string;
    name: string;
    revision: number;
    definition: Omit<PlanningProfileDefinition, 'applicabilityNote'>;
  };
  id: string;
  name: string;
  personId: string;
  personName: string;
  startOn: string;
  endOn: string;
  publishedAt: number;
  planId: string;
  choices: PlanningChoice[];
  forecast: PlanningForecast;
  canOpenPlan: boolean; // false for non-managers; never infer authorization from ID
}
export interface PlanningMutationResult {
  id: string;
  version: number;
  outcome?: PlanningOutcome;
  planId?: string | null;
}
export interface PlanningIdentity {
  id: string;
  version: number;
  idempotencyKey: string;
}
export interface PlanningCreateInput {
  name: string;
  startOn: string;
  endOn: string;
  profileId: string;
  selection: RosterSelection;
  demands: PlanningDemand[];
  reason: string;
  idempotencyKey: string;
}
export type PlanningCommand =
  | {
      action: 'skill.save';
      data: {
        id?: string;
        version?: number;
        code: string;
        name: string;
        status: 'active' | 'inactive';
        idempotencyKey: string;
      };
    }
  | {
      action: 'qualification.save';
      data: {
        id?: string;
        version?: number;
        personId: string;
        skillId: string;
        startOn: string;
        endOn: string | null;
        reason: string;
        idempotencyKey: string;
      };
    }
  | {
      action: 'qualification.revoke';
      data: PlanningIdentity & { reason: string };
    }
  | {
      action: 'profile.save';
      data: {
        id?: string;
        version?: number;
        name: string;
        definition: PlanningProfileDefinition;
        idempotencyKey: string;
      };
    }
  | {
      action: 'profile.publish';
      data: PlanningIdentity & { expectedLatestPublishedId: string | null };
    }
  | { action: 'run.create'; data: PlanningCreateInput }
  | {
      action: 'run.update';
      data: PlanningIdentity & {
        name?: string;
        profileId?: string;
        demands?: PlanningDemand[];
        reason?: string;
      };
    }
  | { action: 'run.generate'; data: PlanningIdentity }
  | {
      action: 'run.review';
      data: PlanningIdentity & { manifestHash: string; reason: string };
    }
  | { action: 'run.publish'; data: PlanningIdentity & { manifestHash: string } }
  | { action: 'run.cancel'; data: PlanningIdentity & { reason: string } };
