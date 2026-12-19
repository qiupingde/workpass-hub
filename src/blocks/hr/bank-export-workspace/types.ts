import type {
  MaybankApsProfile,
  UobV304LegacyProfile,
} from '@/config/hr/bank-export';

export interface BankCapability {
  id: string;
  name?: string;
  label?: string;
  [key: string]: unknown;
}

export interface BankProfileView {
  id: string;
  profileKey: string;
  revision: number;
  bankId: string;
  label: string;
  debitAccountMasked: string;
  debitAccountName: string;
  debitBankBic: string;
  organisationId: string;
  formatProfile: Record<string, unknown> | null;
  companyConfirmed: boolean;
  legacyUobAcknowledged: boolean;
  uobV304?: UobV304LegacyProfile;
  maybankAps?: MaybankApsProfile;
  enabled: boolean;
  version: number;
}

export interface BeneficiaryView {
  id: string;
  personId: string;
  slot?: 1 | 2;
  employeeName: string;
  bankBic: string;
  accountMasked: string;
  accountName: string;
  version: number;
  /** A changed account is unpayable until another user confirms it. */
  confirmed: boolean;
  confirmedAt: number | null;
  canConfirm: boolean;
}

export interface EligiblePayroll {
  id: string;
  personId: string;
  employeeName: string;
  period: string;
  currency: string;
  version: number;
  netCents: number;
  paidCents: number;
  reservedCents: number;
  payableCents: number;
  beneficiaryId: string | null;
  beneficiaryConfirmed: boolean;
}

export interface BankBatch {
  id: string;
  profileId: string;
  bankId: string;
  status: 'prepared' | 'exported' | 'submitted' | 'cancelled';
  paymentDate: string;
  reference: string;
  itemCount: number;
  totalAmountCents: number;
  version: number;
  artifactId?: string | null;
  fileName?: string | null;
  checksum?: string | null;
  submittedReference?: string | null;
  profileLabel?: string;
  profileRevision?: number;
  formatId?: string;
  formatVersion?: string;
  warnings?: string[];
  recordedCents?: number;
  recordedItemCount?: number;
  reservedCents?: number;
  rejectedItemCount?: number;
  returnedItemCount?: number;
  createdAt: number;
  items: {
    id: string;
    payrollId: string;
    personId: string;
    employeeName: string;
    bankBic: string;
    accountMasked: string;
    amountCents: number;
    status: string;
    version: number;
    paymentId?: string | null;
    releaseDisposition?:
      | 'batch_cancelled'
      | 'bank_rejected'
      | 'bank_returned'
      | null;
  }[];
}

export interface BankExportView {
  profiles: BankProfileView[];
  beneficiaries: BeneficiaryView[];
  eligiblePayrolls: EligiblePayroll[];
  legacyPayrollsNeedReview?: number;
  people: { id: string; fullName: string; personnelCode: string }[];
  batches: BankBatch[];
  permissions: string[];
  banks: BankCapability[];
}

export interface BankCommand {
  action: string;
  [key: string]: unknown;
}

export type SubmitBankCommand = (
  command: BankCommand
) => Promise<{ id?: string; artifactId?: string }>;

export function profileReady(profile?: BankProfileView) {
  return !!(
    profile?.enabled &&
    profile.companyConfirmed &&
    (profile.formatProfile ||
      profile.maybankAps ||
      (profile.uobV304 && profile.legacyUobAcknowledged))
  );
}
