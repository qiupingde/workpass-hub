import { tDynamic } from '@/core/i18n/dynamic';
import type { HrPerson } from '@/config/hr/types';

export const t = (key: string) => tDynamic('hr.onboarding.' + key);

export const fieldLabel = (key: string) => tDynamic('hr.field.' + key);

export const steps = [
  'source',
  'identity',
  'application',
  'checklist',
] as const;

export type Step = (typeof steps)[number];

export type Origin = 'ipa' | 'passport';

export type CheckStatus = 'pending' | 'done' | 'deferred' | 'not_applicable';

export type ChecklistItem = {
  key: string;
  title: string;
  status: CheckStatus;
  notes?: string;
};

export type DraftData = {
  person: Record<string, unknown>;
  application: Record<string, unknown>;
  source: { filename?: string; mime?: string; kind: string };
  ipaReview?: IpaReview;
  salaryTerms?: Partial<
    Record<(typeof currencyFields)[number], number | null> &
      Record<(typeof termNumberFields)[number], number | null> &
      Record<(typeof termTextFields)[number] | 'housingProvided', string>
  > & { fixedDeductionCents?: number | null; notes?: string };
  checklist: ChecklistItem[];
  review: {
    identityConfirmed: boolean;
    applicationConfirmed: boolean;
    checklistConfirmed: boolean;
  };
};

export type IpaReview = {
  primaryId: string;
  secondaryId: string;
  samePerson: boolean;
  finalized?: boolean;
  identityConflictConfirmed?: boolean;
  identityConflictReason?: string;
  choices: Record<string, 'primary' | 'secondary' | 'manual'>;
  confirmed: Record<string, string | number | null>;
};

export type Draft = {
  id: string;
  version: number;
  origin: Origin;
  step: Step;
  status: string;
  sourceFileId?: string | null;
  secondarySourceFileId?: string | null;
  secondarySourceFile?: {
    filename: string;
    mime: string;
    size: number;
    kind: string;
  } | null;
  sourceFile?: {
    filename: string;
    mime: string;
    size: number;
    kind: string;
  } | null;
  updatedAt: number;
  data: DraftData;
  policy: {
    version: number;
    rules: Record<string, 'optional' | 'required' | 'deferrable'>;
  };
  readiness: {
    ready: boolean;
    issues: { step: Step; field: string; message: string }[];
  };
};

export type DraftSummary = {
  id: string;
  version: number;
  origin: Origin;
  step: Step;
  name?: string;
  updatedAt: number;
  status?: string;
};

export type Preview = {
  fields: Record<string, unknown>;
  kind: string;
  warnings: string[];
};

export type Run = (
  action: string,
  data: Record<string, unknown>
) => Promise<Record<string, unknown>>;

export type Props = {
  companyId: string;
  companyName: string;
  companyUen?: string;
  existingPeople?: HrPerson[];
  initialDraftId?: string;
  initialOrigin?: Origin;
  initialPerson?: Record<string, string>;
  initialFile?: File | null;
  initialPassportReview?: {
    issuingCountry: string;
    formatValid: boolean;
    checksValid: boolean;
    reviewed: true;
  };
  onClose: () => void;
  onCommitted: (result: {
    personId: string;
    applicationId: string | null;
  }) => void;
  onRefresh: () => Promise<unknown>;
  run: Run;
};

export const personFields = [
  'personnelCode',
  'fullName',
  'passportNumber',
  'nationality',
  'homeRegion',
  'payslipLocale',
  'gender',
  'dob',
  'passportExpiry',
  'fin',
  'wpNumber',
  'occupation',
  'phone',
  'chineseName',
  'profileEmail',
  'homeCountryAddress',
  'singaporeAddress',
  'emergencyContactName',
  'emergencyContactRelationship',
  'emergencyContactPhone',
  'fatherName',
  'motherName',
  'previousEmployer',
  'shoeSize',
] as const;
export const configurableProfileFields = [
  'chineseName',
  'profileEmail',
  'homeCountryAddress',
  'singaporeAddress',
  'emergencyContactName',
  'emergencyContactRelationship',
  'emergencyContactPhone',
  'fatherName',
  'motherName',
  'previousEmployer',
] as const;

export const applicationFields = [
  'employerName',
  'employerUen',
  'mainContractor',
  'arrivalOn',
  'cpfNumber',
  'reference',
  'submittedOn',
  'ipaExpiry',
  'notes',
] as const;

export const trackedChecks = [
  'dob',
  'passportExpiry',
  'education',
  'sourceDocument',
  'reference',
] as const;

export const currencyFields = [
  'basicSalaryCents',
  'fixedAllowanceCents',
  'monthlySalaryCents',
  'housingDeductionCents',
  'otherDeductionCents',
  'otRateCents',
  'dailyRateCents',
  'levyCents',
] as const;

export const currencyLabels = {
  basicSalaryCents: 'basicSalary',
  fixedAllowanceCents: 'allowance',
  monthlySalaryCents: 'monthlySalary',
  housingDeductionCents: 'housingDeduction',
  otherDeductionCents: 'otherDeduction',
  otRateCents: 'otRate',
  dailyRateCents: 'dailyRate',
  levyCents: 'levy',
  fixedDeductionCents: 'deductions',
};

export const termNumberFields = ['weeklyHours', 'workingDays'] as const;

export const termTextFields = ['industry', 'sbReference'] as const;

export const legacyCurrencyFields = ['fixedDeductionCents'] as const;

export const checkTitle = (key: string) =>
  key === 'education'
    ? tDynamic('hr.record.education')
    : ['sourceDocument', 'reference'].includes(key)
      ? t(key)
      : fieldLabel(key);

export const asText = (v: unknown) =>
  v === undefined || v === null ? '' : String(v);
