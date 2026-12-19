import type {
  hrApplication,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployment,
  hrMembership,
  hrPerson,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';

import type { HrRole } from './permissions';

export type { HrRole, HrPermission } from './permissions';
export interface HrContext {
  userId: string;
  companyId: string;
  membershipId: string;
  personId?: string | null;
  role: HrRole;
  permissions: string[];
  /** Employee self-service payslip, independent of login and attendance. */
  selfPayslipEnabled?: boolean;
}
export type HrCompany = typeof hrCompany.$inferSelect;
export type HrMembership = typeof hrMembership.$inferSelect & {
  name?: string;
  email?: string;
};
export type HrPerson = typeof hrPerson.$inferSelect;
export type HrApplication = typeof hrApplication.$inferSelect;
export type HrTask = typeof hrTask.$inferSelect;
export type HrSite = typeof hrSite.$inferSelect;
export type HrAssignment = typeof hrAssignment.$inferSelect;
export type HrEmployment = typeof hrEmployment.$inferSelect;
export type HrRecord = typeof hrRecord.$inferSelect;
export type HrDocument = Omit<typeof hrDocument.$inferSelect, 'storageKey'>;
export type HrAuditLog = typeof hrAuditLog.$inferSelect & {
  actorName?: string;
};
export type HrTag = typeof hrTag.$inferSelect;
export type HrPersonTag = typeof hrPersonTag.$inferSelect;
export type HrTimeline = typeof hrTimeline.$inferSelect;
export const APPLICATION_STATUSES = [
  'draft',
  'submitted',
  'ipa_approved',
  'preparing',
  'issued',
  'card_received',
  'closed',
  'rejected',
  'withdrawn',
] as const;
export const RECORD_KINDS = [
  'passport',
  'education',
  'work_history',
  'certificate',
  'insurance',
  'security_bond',
  'pcp',
  'medical',
  'accommodation',
  'leave',
  'salary_change',
  'salary_terms',
  'contract',
  'onboard',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
/** One server-side page of a workspace list (`/api/hr/workspace?list=...`). */
export interface HrListPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface HrWorkspace {
  capabilities?: { payslipLocale?: boolean; homeRegion?: boolean };
  companies: HrCompany[];
  company: HrCompany;
  membership: HrMembership;
  permissions: string[];
  members: HrMembership[];
  people: HrPerson[];
  applications: HrApplication[];
  tasks: HrTask[];
  sites: HrSite[];
  assignments: HrAssignment[];
  employments: HrEmployment[];
  records: HrRecord[];
  documents: HrDocument[];
  timeline: HrTimeline[];
  auditLogs: HrAuditLog[];
  tags: HrTag[];
  personTags: HrPersonTag[];
  onboardingDrafts: {
    id: string;
    version: number;
    origin: string;
    step: string;
    name: string;
    updatedAt: number;
  }[];
}
export interface HrCommand {
  companyId?: string;
  action: string;
  data: Record<string, unknown>;
}
