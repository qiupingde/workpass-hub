/** Pure planning kernel input. The service verifies source authenticity, scope and
 * completeness before calling this module; these types never grant authority. */
export interface PlanningInterval {
  startMinute: number;
  endMinute: number;
}
export interface PlanningDutyRule extends PlanningInterval {
  breaks: PlanningInterval[];
}
export interface PlanningEffectiveWindow {
  startOn: string;
  endOn: string | null;
}
export interface PlanningKernelPerson {
  id: string;
  active: boolean;
  sites: Array<PlanningEffectiveWindow & { siteId: string }>;
  qualifications: Array<PlanningEffectiveWindow & { skillId: string }>;
  /** Explicit unassigned/rest sources, locks on empty dates, employment boundaries,
   * or other confirmed restrictions. A fixed working duty is represented below. */
  unavailable: Array<{ date: string; codes: string[] }>;
  /** Ambiguous roster/source dates. Never replaced by a zero planned quantity. */
  unknownDates: Array<{ date: string; codes: string[] }>;
}
export interface PlanningKernelDemand {
  id: string;
  businessDate: string;
  siteId: string;
  shiftId: string;
  requiredSkillIds: string[];
  headcount: number;
  rule: PlanningDutyRule;
}
export interface PlanningFixedDuty {
  id: string;
  personId: string;
  businessDate: string;
  /** Null means the fixed source has no trustworthy worksite association. */
  siteId: string | null;
  shiftId: string;
  rule: PlanningDutyRule;
}
export interface PlanningKernelConstraints {
  /** Sunday=0. No locale or statutory default is inferred. */
  weekStartsOn: number;
  minRestMinutes: number;
  /** Counts actual calendar dates containing positive planned work. */
  maxConsecutiveDays: number | null;
  maxNetMinutesPerDay: number | null;
  maxNetMinutesPerWeek: number | null;
  maxNetMinutesPerMonth: number | null;
}
export interface PlanningKernelInput {
  startOn: string;
  endOn: string;
  /** Fully loaded context must include complete cap windows and both rest/streak
   * boundaries. Missing data is explicitly represented in unknownDates. */
  contextStartOn: string;
  contextEndOn: string;
  people: PlanningKernelPerson[];
  demands: PlanningKernelDemand[];
  fixedDuties: PlanningFixedDuty[];
  /** Approved leave uses actual-date intervals, without private leave reasons. */
  absences: Array<
    PlanningInterval & { id: string; personId: string; date: string }
  >;
  constraints: PlanningKernelConstraints;
  budget?: { maxNodes?: number; maxChecks?: number };
}
export type PlanningRejectionCode =
  | 'inactive_person'
  | 'site_unavailable'
  | 'skill_unavailable'
  | 'unavailable_day'
  | 'unknown_context'
  | 'approved_leave'
  | 'fixed_duty_mismatch'
  | 'person_day_occupied'
  | 'overlapping_duty'
  | 'minimum_rest'
  | 'consecutive_days'
  | 'day_limit'
  | 'week_limit'
  | 'month_limit';
export interface PlanningKernelAssignment {
  demandId: string;
  position: number;
  personId: string;
  source: 'existing' | 'new';
  fixedDutyId: string | null;
}
export interface PlanningConstraintIssue {
  code: PlanningRejectionCode;
  personId: string;
  startOn: string;
  endOn: string;
  observed: number;
  limit: number;
}
export interface PlanningKernelResult {
  version: 'c3c-1';
  measurementBasis: 'local_clock_minutes';
  status: 'feasible' | 'infeasible_proven' | 'search_exhausted';
  /** Empty unless every demand is filled and independently revalidated. */
  assignments: PlanningKernelAssignment[];
  /** Diagnostic only. Not publishable and not a partially adopted schedule. */
  bestPartial: PlanningKernelAssignment[];
  baselineIssues: PlanningConstraintIssue[];
  demandDiagnostics: Array<{
    demandId: string;
    required: number;
    eligiblePeople: number;
    rejections: Array<{ code: PlanningRejectionCode; people: number }>;
  }>;
  search: {
    nodes: number;
    checks: number;
    maxNodes: number;
    maxChecks: number;
    /** Counts rejected search choices, not distinct employees or an unsat core. */
    rejectedChoices: Partial<Record<PlanningRejectionCode, number>>;
    exhaustive: boolean;
    optimalityClaimed: false;
  };
}
export interface PlanningForecastDay {
  date: string;
  plannedNetMinutes: number | null;
  sourceIds: string[];
  unknownCodes: string[];
}
export interface PlanningForecastWindow {
  window: 'day' | 'week' | 'month';
  startOn: string;
  endOn: string;
  plannedNetMinutes: number | null;
  maxMinutes: number | null;
  overByMinutes: number | null;
  coverageComplete: boolean;
}
export interface PlanningKernelForecast {
  measurementBasis: 'local_clock_minutes';
  quantity: 'planned_net_minutes';
  personId: string;
  startOn: string;
  endOn: string;
  totalPlannedNetMinutes: number | null;
  days: PlanningForecastDay[];
  windows: PlanningForecastWindow[];
  /** Actual canonical usage belongs to a separate service projection. */
  actualIncluded: false;
}
