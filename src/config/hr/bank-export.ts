/** Client-safe contracts. A company-approved profile is not a bank certification. */
export const BANK_EXPORT_BANK_IDS = [
  'DBS',
  'OCBC',
  'UOB',
  'SCB',
  'HSBC',
  'MAYBANK',
  'CIMB',
] as const;
export type BankExportBankId = (typeof BANK_EXPORT_BANK_IDS)[number];

export const BANK_EXPORT_BANKS = [
  {
    id: 'DBS',
    name: 'DBS / POSB IDEAL',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: true,
    paymentApi: true,
    missingSpecification:
      'Obtain current IDEAL UFF 2.2 payroll layout, code tables and acknowledgement specification.',
    sourceUrl:
      'https://www.dbs.com.sg/sme/contact-us.page/files-upload-of-universal-file-format',
  },
  {
    id: 'OCBC',
    name: 'OCBC Velocity',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: true,
    paymentApi: true,
    missingSpecification:
      'Obtain the current payroll upload layout, encoding and item result specification for the subscribed channel.',
    sourceUrl:
      'https://www.ocbc.com/business-banking/help-and-support/business-internet-banking/general',
  },
  {
    id: 'UOB',
    name: 'UOB Infinity',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: true,
    paymentApi: true,
    missingSpecification:
      'Obtain the current SG FAST/GIRO template. Optional v3.04 GIRO serializer requires documented acceptance of legacy layout and ambiguous 1055-byte padding.',
    sourceUrl:
      'https://www.uob.com.sg/business/transact/payments/payroll-services.page',
    legacyFormatId: 'uob-giro-payroll-v3.04-legacy',
  },
  {
    id: 'SCB',
    name: 'Standard Chartered Straight2Bank',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: true,
    paymentApi: true,
    missingSpecification:
      'Obtain the current Singapore payroll template, mapping, cut-off and item result specification.',
    sourceUrl: 'https://www.sc.com/sg/business-channels-access/straight2bank/',
  },
  {
    id: 'HSBC',
    name: 'HSBC HSBCnet',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: true,
    paymentApi: true,
    missingSpecification:
      'Obtain the Singapore payroll Message Implementation Guide and approved channel profile.',
    sourceUrl:
      'https://www.hsbcnet.com/-/media/hsbcnet/client-transition/hsbcnet-file-upload-guide.pdf',
  },
  {
    id: 'MAYBANK',
    name: 'Maybank Singapore APS+',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: null,
    paymentApi: null,
    missingSpecification:
      'Optional November 2018 standard APS+ ASCII subset requires current channel and ASCII/CRLF confirmation; current field limits and Unicode rules remain unverified. Enhanced APS+ needs its own template.',
    sourceUrl:
      'https://www.maybank2u.com.sg/iwov-resources/sg/pdf/eservices/aps-guide.pdf',
    legacyFormatId: 'maybank-aps-standard-2018-ascii',
  },
  {
    id: 'CIMB',
    name: 'CIMB BizChannel',
    readiness: 'requires_bank_confirmation',
    portalPayroll: true,
    hostToHost: true,
    paymentApi: true,
    missingSpecification:
      'Obtain the Singapore payroll upload layout and acknowledgement specification for this account.',
    sourceUrl:
      'https://www.cimb.com.sg/en/business/solutions-products/cash-management/payments-cimb.html',
  },
] as const;
export const bankExportBanks = BANK_EXPORT_BANKS;

export interface BankExportItemSnapshot {
  instructionId: string;
  payrollId: string;
  employeeName: string;
  bankBic: string;
  bankAccount: string;
  amountCents: number;
  reference: string;
}
export interface BankExportSnapshot {
  batchId: string;
  paymentDate: string;
  debitAccount: string;
  debitAccountName?: string;
  debitBankBic?: string;
  organisationId?: string;
  reference: string;
  items: BankExportItemSnapshot[];
}
export type BankExportFieldSource =
  | 'batchId'
  | 'paymentDate'
  | 'debitAccount'
  | 'debitAccountName'
  | 'debitBankBic'
  | 'organisationId'
  | 'reference'
  | 'itemCount'
  | 'totalAmountCents'
  | 'item.instructionId'
  | 'item.payrollId'
  | 'item.employeeName'
  | 'item.bankBic'
  | 'item.bankAccount'
  | 'item.amountCents'
  | 'item.reference'
  | 'item.sequence';
export interface BankExportField {
  /** Exactly one of source or literal. No expressions or property traversal. */
  source?: BankExportFieldSource;
  literal?: string;
  format?: 'text' | 'cents' | 'amount-decimal' | 'date-yyyymmdd';
  required?: boolean;
  maxBytes?: number;
  characters?: 'ascii-printable' | 'alphanumeric' | 'digits' | 'bic';
  /** Fixed-width fields require width. Padding is deliberate, never truncation. */
  width?: number;
  align?: 'left' | 'right';
  pad?: ' ' | '0';
}
export interface BankExportProfileApproval {
  approvedBy: string;
  approvedAt: string;
  /** A bank specification/version or approval record reference, not an executable URL. */
  source: string;
}
export interface BankExportTemplateProfile {
  templateId: string;
  specVersion: string;
  bankId: BankExportBankId;
  companyApproved: true;
  approval: BankExportProfileApproval;
  format: {
    kind: 'csv' | 'fixed-width';
    encoding: 'ascii' | 'utf-8';
    lineEnding: 'CRLF' | 'LF';
    bom: boolean;
    finalNewline: boolean;
    /** Tokens: {batchId}, {paymentDate} (YYYYMMDD), {reference}. */
    fileNamePattern: string;
    maxItems?: number;
    /** Additional bank limit, bounded by the application's 16 MiB export limit. */
    maxFileBytes?: number;
    delimiter?: ',' | '%' | '|' | ';' | '\t';
    quote?: 'rfc4180' | 'none';
    recordLength?: number;
    header?: BankExportField[];
    itemFields: BankExportField[];
    trailer?: BankExportField[];
    /** Company-supplied bank calendar. JS weekday numbers: Sunday 0. */
    allowedWeekdays?: number[];
    holidays?: string[];
    maxFutureCalendarDays?: number;
  };
}
export type BankExportFormatProfile = BankExportTemplateProfile;
export interface UobV304LegacyProfile {
  formatId: 'uob-giro-payroll-v3.04-legacy';
  companyApproved: true;
  approval: BankExportProfileApproval;
  confirmation: {
    currentChannelAcceptsLegacy: true;
    recordPadding1055Confirmed: true;
    evidenceReference: string;
  };
  creationDate: string;
  sequenceNumber: number;
  serviceType: 'NORMAL' | 'EXPRESS';
  holidays: string[];
}
export interface MaybankApsProfile {
  formatId: 'maybank-aps-standard-2018-ascii';
  companyApproved: true;
  approval: BankExportProfileApproval;
  confirmation: {
    currentChannelAcceptsFormat: true;
    asciiCrlfConfirmed: true;
    evidenceReference: string;
  };
  /** The approved portal filename, including .txt, at most 20 characters. */
  fileName: string;
}
export interface RenderBankExportInput {
  bankId: BankExportBankId;
  snapshot: BankExportSnapshot;
  formatProfile?: BankExportTemplateProfile;
  legacyUobAcknowledged?: boolean;
  uobV304?: UobV304LegacyProfile;
  maybankAps?: MaybankApsProfile;
  /** Server-supplied Singapore calendar date; deterministic validation in tests. */
  asOfDate?: string;
}
export interface BankExportRenderedFile {
  fileName: string;
  content: Uint8Array;
  mimeType: 'text/plain' | 'text/csv';
  formatId: string;
  formatVersion: string;
  recordCount: number;
  totalAmountCents: number;
  checksum?: string;
  warnings: string[];
}
