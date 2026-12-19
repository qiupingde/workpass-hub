/** Client-safe M2-B contract. Raw evidence, acceptance and payroll approval are distinct. */
import type { RosterDayControl, RosterScheduleSource } from './roster';
import type {
  ScheduleCalculationResult,
  ScheduleCalendarDay,
  ScheduleInterval,
  ScheduleLeaveInterval,
  ScheduleShiftVersion,
} from './scheduling';

export type AttendanceEventKind =
  | 'clock_in'
  | 'clock_out'
  | 'break_start'
  | 'break_end';
export type AttendanceSource =
  | 'live_manual'
  | 'offline_manual'
  | 'face_verified'
  | 'legacy_face'
  | 'approved_correction';
export type AttendanceDisposition = 'accepted' | 'review_required' | 'rejected';
export type AttendanceGeometry =
  | 'within'
  | 'outside'
  | 'boundary_uncertain'
  | 'unknown';
export interface AttendancePage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface AttendancePerson {
  id: string;
  name: string;
  personCode: string;
}
export interface AttendanceLocation {
  status: 'available' | 'denied' | 'unavailable' | 'not_requested';
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAt?: number;
  /** Monotonic age reported by the device; retained as evidence, never trusted proof. */
  ageAtCaptureMs?: number;
  mockReported?: boolean;
}
export interface AttendanceDevice {
  installationId: string;
  platform: 'android' | 'web';
  appVersion?: string;
}
export interface AttendanceFenceDefinition {
  siteId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  maxAccuracyMeters: number;
  maxLocationAgeSeconds: number;
  maxFutureSkewSeconds: number;
  mode: 'advisory' | 'required';
}
export interface AttendanceFence {
  id: string;
  key: string;
  revision: number;
  version: number;
  status: 'draft' | 'published';
  isCurrent: boolean;
  definition: AttendanceFenceDefinition;
}
export interface AttendanceLocationResult {
  distanceMeters: number | null;
  accuracyMeters: number | null;
  geometry: AttendanceGeometry;
  flags: string[];
  disposition: 'ok' | 'warning' | 'manual_review_required';
  fenceId: string | null;
  fenceVersion: number | null;
  identityVerified: false;
}
export interface AttendanceSite {
  id: string;
  name: string;
  fence: AttendanceFence | null;
  /** Map-picked site point and address (read-only display on the worker app). */
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
}
export interface AttendanceSiteAccess {
  personId: string;
  mode: 'company_all' | 'selected';
  siteIds: string[];
  /** Zero denotes the inherited default, before the first explicit save. */
  version: number;
  /** Read-only labels for selected IDs, including inactive or missing sites. */
  selectedSites?: Array<{
    id: string;
    name: string | null;
    status: 'active' | 'inactive' | 'unknown';
  }>;
}
export interface AttendanceSiteDiscovery {
  personId: string;
  mode: AttendanceSiteAccess['mode'];
  version: number;
  serverNow: number;
  /** Modern face clock-ins at unfenced sites are held for review. */
  unfencedFaceReview: true;
  /** Opaque consistency token for the complete evaluated result, not authorization. */
  snapshot: string;
  items: (AttendanceSite & {
    location: AttendanceLocationResult;
    eligible: boolean;
  })[];
  total: number;
  page: number;
  pageSize: number;
  recommendedSiteId: string | null;
  reasonCodes: string[];
}
export interface AttendanceOpenClock {
  id: string;
  version: number;
  clientSessionId: string | null;
  siteId: string;
  siteName: string;
  startedAt: number;
  businessDate: string;
  timezone: string;
  breakState: 'working' | 'on_break';
  breakStartedAt: number | null;
  canClockOut: boolean;
  canStartBreak: boolean;
  canEndBreak: boolean;
}
export interface AttendanceConfiguration {
  /** Advisory snapshot; final server verification enforces the current policy. */
  faceReviewRequired?: boolean;
  /** Unapproved evidence only; not an open, effective or payable clock. */
  pendingFaceClock?: {
    eventId: string;
    outcomeVersion: number;
    clientSessionId: string;
    siteId: string;
    siteName: string;
    businessDate: string;
    receivedAt: number;
  } | null;
  pendingFaceClockAmbiguous?: boolean;
  personId: string | null;
  timezone: string;
  serverNow: number;
  canRead: boolean;
  canReadTeam: boolean;
  canManageFences: boolean;
  canReviewCorrections: boolean;
  canCreatePlaceholders: boolean;
  canCreateDrafts: boolean;
  canRecordOwn: boolean;
  manualEnabled: boolean;
  offlineEnabled: boolean;
  openClock: AttendanceOpenClock | null;
  limits: {
    maxSyncEvents: number;
    maxSessionHours: number;
    maxOfflineDays: number;
    maxFutureMinutes: number;
    maxPageSize: number;
    maxCorrectionOperations: number;
    maxAttachments: number;
    maxAttachmentBytes: number;
  };
}
export interface AttendanceEventInput {
  clientEventId: string;
  clientSessionId: string;
  expectedPersonId: string;
  kind: AttendanceEventKind;
  siteId: string;
  deviceCapturedAt: number;
  device: AttendanceDevice;
  location: AttendanceLocation;
  serverClockId?: string;
  expectedClockVersion?: number;
  fenceId?: string;
  fenceVersion?: number;
  photoAttachmentId?: string;
}
export type AttendanceFaceEvidence = Omit<
  AttendanceEventInput,
  'kind' | 'siteId'
>;
/** HTTP success means durable receipt. The disposition/reasonCodes decide how it was used. */
export interface AttendanceReceipt {
  clientEventId: string;
  eventId: string;
  receivedAt: number;
  disposition: AttendanceDisposition;
  reasonCodes: string[];
  clockSessionId: string | null;
  replayed: boolean;
}
export interface AttendanceRecordResult {
  receipt: AttendanceReceipt;
  openClock: AttendanceOpenClock | null;
}
export interface AttendanceSyncResult {
  items: Array<
    | AttendanceReceipt
    | {
        clientEventId: string;
        eventId: null;
        disposition: 'not_received';
        reasonCodes: string[];
        retryable: boolean;
      }
  >;
  openClock: AttendanceOpenClock | null;
}
export interface AttendanceAttachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  purpose: 'event_photo' | 'correction';
  createdAt: number;
  canDownload: boolean;
}
export interface AttendanceEventSummary {
  id: string;
  clientEventId: string | null;
  personId: string;
  personName: string;
  siteId: string;
  siteName: string;
  kind: AttendanceEventKind;
  source: AttendanceSource;
  deviceCapturedAt: number | null;
  receivedAt: number;
  effectiveAt: number | null;
  timeAuthority:
    | 'server'
    | 'reported_device'
    | 'approved_correction'
    | 'legacy_server';
  businessDate: string;
  clockSessionId: string | null;
  sessionKey: string;
  disposition: AttendanceDisposition;
  outcomeVersion: number;
  reasonCodes: string[];
  location: AttendanceLocationResult;
  faceVerified: boolean;
  livenessStatus: string | null;
  canOpen: boolean;
  canRequestCorrection: boolean;
}
export interface AttendanceEventDetail extends AttendanceEventSummary {
  pendingClockInEventId?: string | null;
  original: {
    kind: AttendanceEventKind;
    siteId: string;
    deviceCapturedAt: number | null;
    receivedAt: number;
    location: AttendanceLocation | null;
    device: AttendanceDevice | null;
  };
  effective: {
    kind: AttendanceEventKind;
    siteId: string;
    occurredAt: number | null;
    excluded: boolean;
    correctionId: string | null;
  };
  attachments: AttendanceAttachment[];
  canReadPreciseLocation: boolean;
}
export interface AttendanceInterval {
  startAt: number;
  endAt: number;
  eventIds: string[];
}
export interface AttendanceSession {
  id: string;
  version: number;
  sessionKey: string;
  personId: string;
  personName: string;
  siteId: string;
  siteName: string;
  businessDate: string;
  timezone: string;
  startAt: number | null;
  endAt: number | null;
  status: 'open' | 'closed' | 'anomalous' | 'cancelled';
  eventIds: string[];
  workIntervals: AttendanceInterval[];
  breakIntervals: AttendanceInterval[];
  anomalies: Array<{ code: string; eventIds: string[] }>;
  canRequestCorrection: boolean;
}
export type AttendanceDayStatus =
  | 'outside_scope'
  | 'unobserved'
  | 'placeholder'
  | 'open'
  | 'ready'
  | 'review_required'
  | 'confirmed_not_worked';
export interface AttendanceDay {
  scheduleSource?: RosterScheduleSource;
  dayControl?: RosterDayControl;
  id: string | null;
  personId: string;
  personName: string;
  businessDate: string;
  timezone: string;
  version: number | null;
  status: AttendanceDayStatus;
  /** null means no employment history is available (legacy behaviour). */
  employmentInScope?: boolean | null;
  anomalyCodes: string[];
  eventCount: number;
  sessionCount: number;
  actualMinutes: number | null;
  expectedMinutes: number | null;
  lateMinutes: number | null;
  earlyDepartureMinutes: number | null;
  shortMinutes: number | null;
  sourceFingerprint: string | null;
  latestCalculationId: string | null;
  canRequestCorrection: boolean;
  canCreatePlaceholder: boolean;
  canCancelPlaceholder: boolean;
}
export interface AttendanceMonth {
  month: string;
  personId: string;
  personName: string;
  timezone: string;
  days: AttendanceDay[];
}
export type AttendanceCorrectionOperation =
  | {
      kind: 'add_event';
      clientRef: string;
      sessionKey: string;
      eventKind: AttendanceEventKind;
      siteId: string;
      occurredAt: number;
    }
  | {
      kind: 'replace_event';
      eventId: string;
      outcomeVersion: number;
      eventKind: AttendanceEventKind;
      siteId: string;
      occurredAt: number;
    }
  | { kind: 'exclude_event'; eventId: string; outcomeVersion: number }
  | { kind: 'accept_evidence'; eventId: string; outcomeVersion: number }
  | { kind: 'confirm_not_worked'; businessDate: string };
export interface AttendanceCorrectionInput {
  personId: string;
  businessDate: string;
  sourceFingerprint: string;
  operations: AttendanceCorrectionOperation[];
  reason: string;
  attachmentIds: string[];
  supersedesId?: string;
  idempotencyKey: string;
}
export interface AttendanceCorrection {
  id: string;
  version: number;
  personId: string;
  personName: string;
  businessDate: string;
  requestedBy: string;
  requestedByName: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reason: string;
  reviewReason: string;
  reviewedByName: string | null;
  reviewedAt: number | null;
  sourceFingerprint: string;
  before: AttendanceEventDetail[];
  operations: AttendanceCorrectionOperation[];
  attachments: AttendanceAttachment[];
  blockedReasonCodes: string[];
  canReview: boolean;
  canReject?: boolean;
  canCancel: boolean;
}
export interface AttendanceCorrectionPage extends AttendancePage<AttendanceCorrection> {
  canReview: boolean;
}
export interface AttendanceCalculation extends ScheduleCalculationResult {
  id: string | null;
  personId: string;
  personName: string;
  businessDate: string;
  timezone: string;
  status: 'ready' | 'blocked';
  sourceKind: 'attendance_evidence';
  /** Raw/effective attendance fingerprint for correction.submit; combined sourceFingerprint is for calculation save/drafts. */
  attendanceSourceFingerprint: string;
  sourceFingerprint: string;
  /** Current sources still match this calculation; optional for older stored results/clients. */
  sourceCurrent?: boolean;
  streamRevision: number;
  eventIds: string[];
  correctionIds: string[];
  sessionIds: string[];
  source: {
    scheduleSource?: RosterScheduleSource;
    dayControl?: RosterDayControl;
    assignmentId: string | null;
    assignmentVersion: number | null;
    shiftId: string | null;
    shiftRevision: number | null;
    calendarVersion: number;
    approvedLeave: ScheduleLeaveInterval[];
    eventVersions: Array<{ id: string; outcomeVersion: number }>;
  };
  elapsedMinutes: number | null;
  observed: ScheduleInterval[];
  actualBreaks: ScheduleInterval[];
  shift: ScheduleShiftVersion | null;
  calendar: ScheduleCalendarDay[];
  earlyOvertimeConfirmed: boolean;
  lateOvertimeConfirmed: boolean;
  canSave: boolean;
  canCreateDrafts: boolean;
  existingTimesheets: Array<{
    id: string;
    date: string;
    siteId: string;
    status: string;
    version: number;
  }>;
}
export type AttendanceAction =
  | 'face-policy.save'
  | 'site-access.save'
  | 'sites.discover'
  | 'event.record'
  | 'event.sync'
  | 'fence.save'
  | 'fence.publish'
  | 'correction.submit'
  | 'correction.review'
  | 'correction.cancel'
  | 'placeholder.create'
  | 'placeholder.cancel'
  | 'calculation.preview'
  | 'calculation.save'
  | 'drafts.create';
