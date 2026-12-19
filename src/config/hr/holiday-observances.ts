/** Client-safe C3E contracts. Dates are company-local; no pay or entitlement is implied. */
import type { RosterSourceRef } from './roster';

export interface HolidayPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export type HolidayObservanceStatus =
  | 'draft'
  | 'confirmed'
  | 'superseded'
  | 'cancelled';
export interface HolidayOccurrenceReference {
  id: string;
  version: number;
  originalOn: string;
  status: 'active' | 'retired';
  calendarVersion: number;
  canSelect: boolean;
  unavailableCodes: string[];
}
export interface HolidaySourceReference {
  /** Null only for legacy company-calendar dates without a materialized occurrence. */
  occurrenceId: string | null;
  occurrenceVersion: number | null;
  originalOn: string;
  observedOn: string;
  kind: 'company_calendar' | 'personal_observance';
  observanceId: string | null;
  observanceVersion: number | null;
  canOpenRecord: boolean;
}
export interface PersonalCalendarDay {
  date: string;
  timezone: string;
  /** Null is a source conflict, never ordinary time or zero work. */
  holiday: boolean | null;
  workingOverride: boolean | null;
  classification:
    | 'ordinary'
    | 'public_holiday'
    | 'working_override'
    | 'conflict';
  sources: HolidaySourceReference[];
  reasonCodes: string[];
}
export interface HolidayObservanceSummary {
  id: string;
  version: number;
  personId: string;
  personName: string;
  status: HolidayObservanceStatus;
  occurrence: HolidayOccurrenceReference;
  observedOn: string;
  confirmedAt: number | null;
  cancelledAt: number | null;
  sourceCurrent: null;
  canOpenRecord: boolean;
}
export interface HolidayObservanceDetail extends Omit<
  HolidayObservanceSummary,
  'sourceCurrent'
> {
  sourceCurrent: boolean;
  /** Frozen for confirmed history, not today's calendar revision. */
  calendarVersion: number;
  employeeNote: string;
  managementReason: string | null;
  applicabilityBasis: string | null;
  confirmedBy: { userId: string; name: string } | null;
  cancelledBy: { userId: string; name: string } | null;
  cancellationReason: string | null;
  component: {
    configured: boolean;
    key: string | null;
    relation: 'exclusive_same_component' | 'not_configured';
  };
  replacesId: string | null;
  replacesVersion: number | null;
  replacedById: string | null;
  canEdit: boolean;
  canPreview: boolean;
  canConfirm: boolean;
  canCancel: boolean;
  canReplace: boolean;
  blockerCodes: string[];
}
export interface HolidayImpactRecord {
  recordType:
    | 'leave'
    | 'timesheet'
    | 'quantity_statement'
    | 'entitlement_lot'
    | 'payroll';
  id: string | null;
  canOpenRecord: boolean;
  code: string;
  /** Set only when the exact leave endpoint is readable, never guessed by clients. */
  leaveDetailScope?: 'mine' | 'review';
}
export type HolidayImpactContext =
  | {
      mode: 'confirm';
      personId: string;
      occurrenceId: string;
      observedOn: string;
      replacesId?: string;
      replacesVersion?: number;
    }
  | { mode: 'cancel'; id: string; version: number };
export interface HolidayImpactPage extends HolidayPage<HolidayImpactRecord> {
  sourceFingerprint: string;
}
export interface HolidayScheduleSourceLink extends RosterSourceRef {
  personId: string;
  businessDate: string;
  canOpenRecord: boolean;
}
export interface HolidayObservancePreview {
  personId: string;
  occurrence: HolidayOccurrenceReference;
  observedOn: string;
  targetSchedule: {
    status: 'work' | 'rest' | 'non_work' | 'unassigned' | 'unknown';
    source: HolidayScheduleSourceLink | null;
    reasonCodes: string[];
  };
  confirmationMeaning: 'holiday_classification_only';
  sourceFingerprint: string;
  impactContext: HolidayImpactContext;
  before: PersonalCalendarDay[];
  after: PersonalCalendarDay[];
  impacts: Array<{
    recordType: HolidayImpactRecord['recordType'];
    count: number;
  }>;
  /** Convenience first page; use the independent fingerprint-bound impacts GET for later pages. */
  records: HolidayImpactRecord[];
  recordsTruncated: boolean;
  blockerCodes: string[];
  warningCodes: string[];
  canConfirm: boolean;
}
export interface HolidayComponentOption {
  key: string;
  policyNames: string[];
  canSelect: boolean;
  unavailableCodes: string[];
}
export interface HolidayObservanceConfiguration {
  companyId: string;
  personId: string | null;
  timezone: string;
  canManage: boolean;
  canReadOwn: boolean;
  componentRule: { key: string | null; configured: boolean };
  /** Manager-only; a no-longer-selectable current value remains visible. */
  componentOptions: HolidayComponentOption[];
  limits: { maxPageSize: 50; maxRangeDays: 31; maxAffectedDates: 4 };
}
export interface HolidayMutationResult {
  id: string;
  version: number;
}
export interface LeaveDayExplanation {
  date: string;
  chargeStatus: 'included' | 'excluded' | 'unknown';
  reasonCodes: string[];
  calendar: PersonalCalendarDay;
}
