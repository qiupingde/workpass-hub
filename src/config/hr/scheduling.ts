/** Client-safe M2-A contracts. All quantities are minutes, never pay amounts. */
import type {
  HolidaySourceReference,
  PersonalCalendarDay,
} from './holiday-observances';
import type { RosterDayControl, RosterScheduleSource } from './roster';

export interface ScheduleInterval {
  startMinute: number;
  endMinute: number;
}
export type ScheduleDayType = 'work' | 'rest' | 'non_work';
export interface ScheduleDayRule {
  weekday: number; // ISO 1 Monday .. 7 Sunday
  dayType: ScheduleDayType;
  startMinute: number | null; // local minutes from business date midnight, 0..1439
  endMinute: number | null; // may exceed 1440; maximum span 1440 minutes
  breaks: ScheduleInterval[]; // same business-date origin, inside planned interval
}
export interface ScheduleRoundingRule {
  minimumMinutes: number;
  roundingMinutes: 1 | 5 | 10 | 15 | 30 | 60;
  rounding: 'floor' | 'ceil' | 'nearest';
}
export interface ScheduleShiftDefinition {
  code: string;
  name: string;
  enabled: boolean;
  validFrom: string;
  validUntil: string | null;
  days: ScheduleDayRule[]; // exactly seven distinct weekdays
  earlyOvertime: ScheduleRoundingRule;
  lateOvertime: ScheduleRoundingRule;
  restDay: ScheduleRoundingRule;
  publicHoliday: ScheduleRoundingRule;
  lateGraceMinutes: number;
  earlyLeaveGraceMinutes: number;
  graceMode: 'anomaly_only';
  maxWorkMinutes: number | null; // preview warning only; no approval policy inferred
  /**
   * How fixed shift breaks combine with punched breaks. Absent means
   * 'fixed_plus_actual' (both deducted once each), which older revisions froze.
   * 'actual_when_recorded' deducts only punched breaks when any exist.
   */
  breakDeduction?: ScheduleBreakDeduction;
}
export type ScheduleBreakDeduction =
  | 'fixed_plus_actual'
  | 'actual_when_recorded';
export interface ScheduleShiftVersion {
  id: string;
  key: string;
  revision: number;
  version: number;
  status: 'draft' | 'published';
  isCurrent: boolean;
  definition: ScheduleShiftDefinition;
}
export interface SchedulePerson {
  id: string;
  name: string;
  personCode: string;
}
export interface SchedulePage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface ScheduleConfiguration {
  canManage: boolean;
  canReadTeam: boolean;
  personId: string | null;
  timezone: string;
  calendar: { source: 'leave_calendar'; version: number; configured: boolean };
  limits: {
    maxBreaks: number;
    maxObservedIntervals: number;
    maxAssignmentDays: number;
    maxPageSize: number;
  };
}
export interface ScheduleAssignment {
  id: string;
  personId: string;
  personName: string;
  shiftId: string;
  shiftName: string;
  shiftRevision: number;
  startOn: string;
  endOn: string;
  version: number;
  status: 'active' | 'replaced' | 'cancelled';
  replacesId: string | null;
  reason: string;
  canReplace: boolean;
  canCancel: boolean;
}
export interface ScheduleCalendarDay {
  date: string;
  holiday: boolean;
  holidayName: string | null;
  workingOverride: boolean;
  /** Optional personal source, frozen with new snapshots; old history stays absent. */
  holidaySource?: HolidaySourceReference[];
  personalCalendarDay?: PersonalCalendarDay;
}
/** No leave category, policy, reason, balance or medical data. */
export interface ScheduleLeaveInterval {
  id: string;
  version: number;
  date: string;
  startMinute: number;
  endMinute: number;
}
export interface ScheduleMonthDay {
  scheduleSource?: RosterScheduleSource;
  dayControl?: RosterDayControl;
  businessDate: string;
  status: 'scheduled' | 'unassigned' | 'conflict' | 'outside_scope';
  assignmentId: string | null;
  assignmentVersion: number | null;
  shiftId: string | null;
  shiftName: string | null;
  shiftRevision: number | null;
  rule: ScheduleDayRule | null;
  calendar: ScheduleCalendarDay;
  snapshotId: string | null; // latest saved preview, not approved attendance
}
export interface ScheduleMonth {
  month: string;
  personId: string;
  personName: string;
  timezone: string;
  calendarVersion: number;
  days: ScheduleMonthDay[];
}
export interface SchedulePreviewInput {
  personId?: string;
  businessDate: string;
  observed: ScheduleInterval[]; // explicitly supplied simulation, not raw device evidence
  actualBreaks: ScheduleInterval[];
  earlyOvertimeConfirmed: boolean;
  lateOvertimeConfirmed: boolean;
}
export interface ScheduleCalculationInput {
  businessDate: string;
  rule: ScheduleDayRule;
  definition: ScheduleShiftDefinition;
  observed: ScheduleInterval[];
  actualBreaks: ScheduleInterval[];
  earlyOvertimeConfirmed: boolean;
  lateOvertimeConfirmed: boolean;
  calendar: ScheduleCalendarDay[]; // business date and next calendar day
  approvedLeave: ScheduleLeaveInterval[];
}
export interface ScheduleTrace {
  code: string;
  minutes?: number;
  date?: string;
  detail?: string; // optional server-localized safe explanation, not arbitrary HTML
}
export interface ScheduleMinuteBuckets {
  normalMinutes: number;
  earlyOvertimeMinutes: number;
  lateOvertimeMinutes: number;
  restDayMinutes: number;
  publicHolidayMinutes: number;
  nonWorkingDayMinutes: number;
  unconfirmedEarlyMinutes: number;
  unconfirmedLateMinutes: number;
  breakMinutes: number;
  leaveOverlapMinutes: number;
  lateArrivalMinutes: number;
  earlyDepartureMinutes: number;
}
export interface ScheduleCalculationResult {
  measurementBasis: 'local_clock_minutes'; // simulation, not UTC elapsed/device evidence
  plannedMinutes: number | null;
  expectedMinutes: number | null;
  observedMinutes: number | null;
  netObservedMinutes: number | null;
  roundingDeltaMinutes: number | null;
  rawBuckets: ScheduleMinuteBuckets | null;
  buckets: ScheduleMinuteBuckets | null;
  trace: ScheduleTrace[];
  blockers: string[];
  warnings: string[]; // stable codes, translated by clients
}
export interface SchedulePreview extends ScheduleCalculationResult {
  personId: string;
  personName: string;
  businessDate: string;
  timezone: string;
  status: 'ready' | 'blocked';
  canSaveSnapshot: boolean;
  fingerprint: string;
  source: {
    scheduleSource?: RosterScheduleSource;
    dayControl?: RosterDayControl;
    kind: 'manual_simulation';
    assignmentId: string | null;
    assignmentVersion: number | null;
    shiftId: string | null;
    shiftRevision: number | null;
    calendarVersion: number;
    approvedLeave: ScheduleLeaveInterval[];
  };
  input: SchedulePreviewInput;
  calendar: ScheduleCalendarDay[];
  shift: ScheduleShiftVersion | null;
}
export interface ScheduleSnapshot {
  id: string;
  personId: string;
  personName: string;
  businessDate: string;
  createdAt: number;
  status: 'preview';
  preview: SchedulePreview;
}
export type ScheduleAction =
  | 'shift.save'
  | 'shift.publish'
  | 'assignment.save'
  | 'assignment.replace'
  | 'assignment.cancel'
  | 'preview'
  | 'snapshot.save';
