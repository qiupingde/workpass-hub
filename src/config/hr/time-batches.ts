/** Client-safe M2-C1 contract: persisted inputs are distinct from timesheet drafts. */
export interface TimeBatchPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface TimeBatchTemplate {
  startTime: string | null;
  endTime: string | null;
  breakMinutes: number;
  normalMinutes: number;
  otMinutes: number;
  remark: string;
}
export type TimeBatchOverride = Partial<TimeBatchTemplate>;
export interface TimeBatchConfiguration {
  canCreate: boolean;
  canManageCompany: boolean;
  limits: {
    maxPeople: number;
    unitSize: number;
    pageSize: number;
    previewPageSize: number;
    maxItemUpdates: number;
  };
}
export interface TimeBatchSite {
  id: string;
  name: string;
}
export interface TimeBatchPerson {
  id: string;
  name: string;
  personCode: string;
  personnelStatus: string;
}
export type TimeBatchSelection =
  | { mode: 'explicit'; personIds: string[] }
  | { mode: 'all_matching'; search: string; excludedPersonIds: string[] };
export interface TimeBatchIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  retryable: boolean;
}
export interface TimeBatchItem {
  itemId: string;
  ordinal: number;
  unitId: string;
  version: number;
  available: boolean;
  /** Unavailable rows omit all person, input and target fields. */
  personId?: string;
  personName?: string;
  personCode?: string;
  excluded: boolean;
  override?: TimeBatchOverride;
  effective?: TimeBatchTemplate | null;
  status: 'input' | 'saved' | 'submitted' | 'unavailable' | 'excluded';
  issues: TimeBatchIssue[];
  target?: {
    id: string;
    version: number;
    status: string;
    canOpenRecord: boolean;
  } | null;
  canEdit: boolean;
  canExclude: boolean;
}
export interface TimeBatchUnit {
  id: string;
  revision: number;
  inputHash: string;
  itemCount: number;
  includedCount: number;
  savedCount: number;
  submittedCount: number;
  status: 'input' | 'saved' | 'submitted' | 'mixed' | 'excluded';
  errorCount: number;
  warningCount: number;
  canSave: boolean;
  canSubmit: boolean;
  canRefresh: boolean;
}
export interface TimeBatchSummary {
  id: string;
  version: number;
  inputRevision: number;
  siteId: string;
  siteName: string;
  date: string;
  status: 'draft' | 'ready' | 'partial' | 'completed' | 'cancelled';
  atomicity: 'unit';
  createdAt: number;
  updatedAt: number;
  selectionCapturedAt: number;
  selectionHash: string;
  selectedCount: number;
  excludedCount: number;
  savedCount: number;
  submittedCount: number;
  unavailableCount: number;
  errorCount: number;
  warningCount: number;
  previewComplete: boolean;
  previewProcessed: number;
  canEdit: boolean;
  canPreview: boolean;
  canCancel: boolean;
}
export interface TimeBatchDetail extends TimeBatchSummary {
  template: TimeBatchTemplate | null;
  units: TimeBatchUnit[];
}
export interface TimeBatchCreateInput {
  siteId: string;
  date: string;
  selection: TimeBatchSelection;
  template: TimeBatchTemplate | null;
  idempotencyKey: string;
}
export interface TimeBatchUpdateInput {
  id: string;
  version: number;
  template?: TimeBatchTemplate | null;
  items?: Array<{
    itemId: string;
    version: number;
    override?: TimeBatchOverride;
    excluded?: boolean;
  }>;
  idempotencyKey: string;
}
export interface TimeBatchPreviewInput {
  id: string;
  version: number;
  restart?: boolean;
  idempotencyKey: string;
}
export interface TimeBatchUnitInput {
  id: string;
  version: number;
  unitId: string;
  unitRevision: number;
  expectedInputHash: string;
  idempotencyKey: string;
}
export interface TimeBatchMutationResult {
  id: string;
  version: number;
}
export interface TimeBatchUnitResult extends TimeBatchMutationResult {
  unitId: string;
  stage: 'save' | 'submit' | 'refresh';
  outcome: 'committed' | 'replayed' | 'blocked';
  items: Array<{ itemId: string; timesheetId: string; version: number }>;
  issues: Array<{
    itemId: string;
    code: string;
    message: string;
    retryable: boolean;
  }>;
}
export interface TimeBatchReceipt {
  found: boolean;
  action?: string;
  result?: TimeBatchMutationResult | TimeBatchUnitResult;
}
