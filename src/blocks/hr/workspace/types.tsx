import type {
  HrAdvance,
  HrAllocation,
  HrPayment,
  HrPayroll,
  HrTimesheet,
} from '@/config/db/hr-operations-schema';
import { type HrWorkspace as CoreWorkspace } from '@/config/hr/types';

export type Workspace = Omit<
  CoreWorkspace,
  'company' | 'membership' | 'auditLogs'
> & {
  company: CoreWorkspace['company'] | null;
  auditLogs?: AuditEntry[];
  tags?: PersonTag[];
  personTags?: { id: string; personId: string; tagId: string }[];
  membership: CoreWorkspace['membership'] | null;
  summary?: { pendingTimesheets: number };
  /** Platform administrators provision companies; nobody else can. */
  canCreateCompany?: boolean;
  timesheets: HrTimesheet[];
  advances: (HrAdvance & {
    /** Advisory maker-checker eligibility; the server rechecks on approval. */
    canApprove?: boolean;
    remainingCents?: number | null;
    cashEvidenceStatus?: 'verified' | 'review_required' | 'not_disbursed';
  })[];
  payrolls: (HrPayroll & {
    netCents?: number;
    unpaidCents?: number | null;
    bankReservedCents?: number;
    /** Legacy draft only: the viewer is an independent approver (maker-checker). */
    canApprove?: boolean;
    settlementKind?:
      | 'regular_window'
      | 'source_month'
      | 'legacy_month'
      | 'adjustment_payable';
    actualStartOn?: string;
    actualEndOn?: string;
    postingMonth?: string;
    scheduledPayOn?: string | null;
  })[];
  allocations: HrAllocation[];
  payments: HrPayment[];
};

export type PersonTag = {
  id: string;
  companyId: string;
  name: string;
  color: string;
  description: string;
  archived: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
};

export type AuditEntry = {
  id: string;
  companyId: string;
  personId: string | null;
  entityType: string;
  entityId: string;
  action: string;
  actorUserId: string;
  actorName?: string;
  recordedAt: number;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string;
  sensitivity: string;
};

export type Row = { id: string; [key: string]: unknown };

export type Tab =
  | 'overview'
  | 'expiry'
  | 'people'
  | 'applications'
  | 'time'
  | 'finance'
  | 'documents'
  | 'team'
  | 'audit';

export type FinanceTab = 'payrolls' | 'advances' | 'allocations' | 'payments';

export type TeamTab =
  | 'sites'
  | 'assignments'
  | 'members'
  | 'tags'
  | 'companySettings';

export type PersonTab =
  | 'timeline'
  | 'profile'
  | 'applications'
  | 'records'
  | 'documents'
  | 'finance'
  | 'time'
  | 'audit';

export type Source = { type: string; id: string };

export type IpaPreview = {
  fields: Record<string, string | number | boolean | null>;
  kind: string;
  warnings: string[];
};
