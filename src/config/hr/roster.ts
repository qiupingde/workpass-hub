/** Client-safe C2 roster contract. Dates are company-local business dates. */
import type { AppLocale } from '@/config/locale';

import type {
  ScheduleCalendarDay,
  ScheduleDayRule,
  SchedulePage,
  ScheduleSnapshot,
} from './scheduling';

export type RosterSourceKind = 'day_override' | 'person' | 'team' | 'site';
export type RosterStatus =
  | 'scheduled'
  | 'unassigned'
  | 'conflict'
  | 'outside_scope';
export type RosterPlanKind = 'apply' | 'copy' | 'withdraw';
export type RosterPlanStatus = 'draft' | 'published' | 'cancelled';
export type RosterDayPattern = Omit<ScheduleDayRule, 'weekday'>;
export type RosterTarget =
  | {
      kind: 'shift';
      shiftId: string;
      dayRuleOverride?: RosterDayPattern | null;
    }
  | { kind: 'unassigned' };
export interface RosterSourceRef {
  recordType: 'assignment' | 'plan_item';
  id: string;
  version: number;
}
/** Only this person's requested day is readable; canOpenRecord never grants plan access. */
export interface RosterSelectedSource extends RosterSourceRef {
  planningRunId?: string | null;
  plannedSiteId?: string | null;
  kind: RosterSourceKind;
  label: string;
  labelTranslations?: Partial<Record<AppLocale, string>>;
  planId: string | null;
  planRevision: number | null;
  assignmentId: string | null;
  shiftId: string | null;
  shiftRevision: number | null;
  canOpenRecord: boolean;
}
export interface RosterScheduleSource {
  effectiveRule: ScheduleDayRule | null;
  resolverVersion: 'c2-1';
  businessDate: string;
  status: RosterStatus;
  unassignedReason: 'no_source' | 'explicit' | null;
  selected: RosterSelectedSource | null;
  highestCandidateCount: number;
  shadowedCandidateCount: number;
  semanticFingerprint: string | null;
}
export interface RosterDayControl {
  version: number;
  locked: boolean;
  reason: string | null; // manager only; others receive codes, never raw reasons
  protectionCodes: string[];
  canLock: boolean;
  canUnlock: boolean;
}
export interface RosterConfiguration {
  canManage: boolean;
  canReadTeam: boolean;
  personId: string | null;
  timezone: string;
  priorityOrder: RosterSourceKind[];
  limits: {
    maxPeople: number;
    maxPersonDays: number;
    maxRangeDays: number;
    maxPageSize: number;
    previewPageSize: number;
    maxItemUpdates: number;
    maxSearchBytes: number;
  };
}
export interface RosterTeam {
  id: string;
  code: string;
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  status: 'active' | 'inactive';
  version: number;
  activeMembers: number;
  futurePublishedPersonDays: number;
  canEdit: boolean;
}
export interface RosterMember {
  id: string;
  teamId: string;
  personId: string;
  personName: string;
  personCode: string;
  startOn: string;
  endOn: string | null;
  status: 'active' | 'cancelled';
  version: number;
  reason: string;
  futurePublishedPersonDays: number;
  canEdit: boolean;
}
export interface RosterCandidate {
  id: string;
  name: string;
  personCode: string;
  eligibleWindows: Array<{ startOn: string; endOn: string }>;
  eligibleDays: number;
}
export interface RosterSite {
  id: string;
  name: string;
}
export interface RosterSelection {
  mode: 'explicit' | 'all_matching';
  personIds?: string[]; // explicit only; full fixed set, not the visible page
  search?: string; // all_matching only, literal case-insensitive substring
  excludedPersonIds?: string[];
}
export interface RosterExclusions {
  dates: string[];
  weekdays: number[]; // ISO 1..7, target dates
  locked: boolean;
}
export interface RosterIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string; // localized safe text, never HTML
  itemId: string | null;
  relatedRecord?: {
    type: 'timesheet' | 'payroll' | 'plan_item' | 'assignment';
    id: string;
    canOpenRecord: boolean;
  };
}
export interface RosterCounts {
  people: number;
  personDays: number;
  included: number;
  excluded: number;
  changed: number; // candidate mutations, including shadowed additions
  selectedChanged: number;
  errors: number;
  warnings: number;
  active: number;
  replaced: number;
  withdrawn: number;
}
export interface RosterPlanSummary {
  id: string;
  key: string;
  revision: number;
  version: number;
  kind: RosterPlanKind;
  name: string;
  status: RosterPlanStatus;
  sourceKind: RosterSourceKind;
  sourceId: string | null;
  sourceLabel: string;
  sourceLabelTranslations?: Partial<Record<AppLocale, string>>;
  startOn: string;
  endOn: string;
  capturedAt: number;
  selectionHash: string;
  counts: RosterCounts;
  previewProcessed: number;
  previewComplete: boolean;
  ready: boolean;
  manifestHash: string | null;
  publishedAt: number | null;
  canEdit: boolean;
  canPreview: boolean;
  canPublish: boolean;
  canCancel: boolean;
  canWithdraw: boolean;
}
export interface RosterPlan extends RosterPlanSummary {
  template: RosterTarget | null;
  reason: string;
  exclusions: RosterExclusions;
  copy: {
    mode: 'weekly_rule' | 'day_pattern';
    sourceStartOn: string;
    sourceEndOn: string;
    missingSource: 'exclude' | 'explicit_unassigned';
  } | null;
  sourcePlanId: string | null;
}
export interface RosterPlanItem {
  id: string;
  ordinal: number;
  version: number;
  available: boolean;
  personId: string | null;
  personName: string | null;
  businessDate: string | null;
  lifecycle: 'staged' | 'active' | 'replaced' | 'withdrawn';
  excluded: boolean;
  exclusionReason: string | null;
  target: RosterTarget | null;
  override: RosterTarget | null;
  isDayOverride: boolean;
  reason: string | null;
  replacementSources: RosterSourceRef[];
  before: RosterScheduleSource | null;
  after: RosterScheduleSource | null;
  dayControl: RosterDayControl | null;
  issues: RosterIssue[];
  previewed: boolean;
  canEdit: boolean;
}
export interface RosterDay {
  personId: string;
  personName: string;
  businessDate: string;
  timezone: string;
  scheduleSource: RosterScheduleSource;
  dayControl: RosterDayControl;
  rule: ScheduleDayRule | null;
  actualDates: string[];
  /** Current authorized classification for the actual dates; no change to planned work. */
  calendar?: ScheduleCalendarDay[];
  candidates: RosterSelectedSource[]; // authorized person/day projection, not a team roster
  latestSnapshotId: string | null;
  latestCalculationId: string | null;
  canReadHistory: boolean;
}
export interface RosterSourceDetail {
  personId: string;
  businessDate: string;
  source: RosterSelectedSource;
  lifecycle: string;
  rule: ScheduleDayRule | null;
  reason: string | null; // HR/admin only
  publishedAt: number | null;
}
export interface RosterHistoryEntry {
  id: string;
  type: 'schedule_snapshot' | 'attendance_calculation';
  personId: string;
  businessDate: string;
  createdAt: number;
  canOpenRecord: boolean;
}
export interface RosterMutationResult {
  id: string;
  version: number;
  replayed?: boolean;
  futurePublishedPersonDays?: number;
}
export interface RosterPlanCreate {
  name: string;
  sourceKind: RosterSourceKind;
  sourceId?: string | null; // team or site only
  startOn: string;
  endOn: string;
  selection: RosterSelection;
  exclusions: RosterExclusions;
  template: RosterTarget;
  reason: string;
  idempotencyKey: string;
}
export interface RosterPlanCopy extends Omit<RosterPlanCreate, 'template'> {
  sourceStartOn: string;
  sourceEndOn: string;
  mode: 'weekly_rule' | 'day_pattern';
  missingSource: 'exclude' | 'explicit_unassigned';
}
export interface RosterPlanWithdraw {
  sourcePlanId: string;
  name: string;
  startOn: string;
  endOn: string;
  selection: RosterSelection;
  exclusions: RosterExclusions;
  reason: string;
  idempotencyKey: string;
}
export interface RosterPlanItemUpdate {
  id: string;
  version: number;
  override?: RosterTarget | null;
  excluded?: boolean;
  isDayOverride?: boolean;
  reason?: string;
  replacementSources?: RosterSourceRef[];
}
export interface RosterCommandData {
  'team.save': {
    id?: string;
    version?: number;
    code: string;
    name: string;
    nameTranslations?: Partial<Record<AppLocale, string>>;
    status: 'active' | 'inactive';
    idempotencyKey: string;
  };
  'member.save': {
    id?: string;
    version?: number;
    teamId: string;
    personId: string;
    startOn: string;
    endOn: string | null;
    status: 'active' | 'cancelled';
    reason: string;
    idempotencyKey: string;
  };
  'plan.create': RosterPlanCreate;
  'plan.copy': RosterPlanCopy;
  'plan.withdraw': RosterPlanWithdraw;
  'plan.update': {
    id: string;
    version: number;
    name?: string;
    template?: RosterTarget;
    reason?: string;
    items?: RosterPlanItemUpdate[];
    idempotencyKey: string;
  };
  'plan.preview': {
    id: string;
    version: number;
    restart?: boolean;
    idempotencyKey: string;
  };
  'plan.publish': {
    id: string;
    version: number;
    manifestHash: string;
    idempotencyKey: string;
  };
  'plan.cancel': {
    id: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  'day.lock': {
    personId: string;
    businessDate: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
  'day.unlock': {
    personId: string;
    businessDate: string;
    version: number;
    reason: string;
    idempotencyKey: string;
  };
}
export type RosterAction = keyof RosterCommandData;
export type RosterCommand = {
  [A in RosterAction]: {
    companyId: string;
    action: A;
    data: RosterCommandData[A];
  };
}[RosterAction];
export type RosterPage<T> = SchedulePage<T>;
/** Existing exact snapshot endpoint returns the saved JSON unchanged plus present read-only flags. */
export type RosterSnapshot = ScheduleSnapshot;
