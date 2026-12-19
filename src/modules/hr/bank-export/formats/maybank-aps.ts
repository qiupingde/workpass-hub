import type {
  BankExportRenderedFile,
  BankExportSnapshot,
  MaybankApsProfile,
} from '@/config/hr/bank-export';

import { exactKeys, object, validateApproval } from './template';
import {
  ascii,
  checkCalendar,
  encode,
  fail,
  requireText,
  validateBankExportSnapshot,
} from './validation';

export const MAYBANK_APS_SOURCE =
  'https://www.maybank2u.com.sg/iwov-resources/sg/pdf/eservices/aps-guide.pdf';

/** Validate saved configuration without a snapshot, current date or bank connection. */
export function parseMaybankApsProfile(raw: unknown): MaybankApsProfile {
  const profile = object(raw, 'maybankAps');
  if (
    profile.formatId !== 'maybank-aps-standard-2018-ascii' ||
    profile.companyApproved !== true
  )
    fail('Maybank APS+: explicit company approval is required');
  exactKeys(
    profile as unknown as Record<string, unknown>,
    ['formatId', 'companyApproved', 'approval', 'confirmation', 'fileName'],
    'maybankAps'
  );
  validateApproval(profile.approval);
  const confirmation = object(profile.confirmation, 'maybankAps.confirmation');
  if (
    confirmation.currentChannelAcceptsFormat !== true ||
    confirmation.asciiCrlfConfirmed !== true
  )
    fail(
      'Maybank APS+: confirm current standard APS+ channel acceptance and ASCII/CRLF with evidence'
    );
  exactKeys(
    confirmation,
    ['currentChannelAcceptsFormat', 'asciiCrlfConfirmed', 'evidenceReference'],
    'maybankAps.confirmation'
  );
  requireText(
    confirmation.evidenceReference,
    'maybankAps.confirmation.evidenceReference',
    1000
  );
  if (
    typeof profile.fileName !== 'string' ||
    profile.fileName.length > 20 ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]*\.txt$/.test(profile.fileName)
  )
    fail(
      'Maybank APS+ filename: at most 20 characters including .txt; use ASCII letters, digits, underscore or hyphen'
    );
  return JSON.parse(JSON.stringify(profile)) as MaybankApsProfile;
}

/** November 2018 standard APS+ guide, no headers, ASCII subset only. Not enhanced APS+. */
export function renderMaybankAps(
  snapshot: BankExportSnapshot,
  rawProfile: MaybankApsProfile,
  asOfDate: string
): BankExportRenderedFile {
  const profile = parseMaybankApsProfile(rawProfile);
  const totals = validateBankExportSnapshot(snapshot);
  checkCalendar(snapshot.paymentDate, asOfDate);
  function field(value: string, label: string) {
    ascii(value, label);
    if (/[",]/.test(value) || /^[=+@]|^-[A-Za-z0-9(]/.test(value))
      fail(
        `Maybank ${label}: comma, quote or formula-like text cannot be exported in this safe subset; correct the source rather than altering it`
      );
    return value;
  }
  const lines = snapshot.items.map((item) => {
    const amount = BigInt(item.amountCents);
    // Bank, empty Branch, account number, amount, name, remarks. No header/trailer.
    return [
      field(item.bankBic, 'Bank'),
      '',
      field(item.bankAccount, 'Account'),
      `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')}`,
      field(item.employeeName, 'Name'),
      field(item.reference || '-', 'Remarks'),
    ].join(',');
  });
  return {
    fileName: profile.fileName,
    content: encode(`${lines.join('\r\n')}\r\n`, 'ascii', false),
    mimeType: 'text/plain',
    formatId: profile.formatId,
    formatVersion:
      'November 2018 standard APS+ guide, company-confirmed ASCII subset',
    recordCount: totals.itemCount,
    totalAmountCents: totals.totalAmountCents,
    warnings: [
      'Historical standard APS+ six-column layout only. Current channel acceptance and ASCII/CRLF depend on the recorded company evidence; enhanced APS+ is excluded.',
      'Bank-specific field lengths and Unicode rules were not publicly verified. Source text is never truncated; use a company-approved template with maxBytes to enforce current bank field limits.',
      'This file contains no debit account or value date. In the bank portal choose the frozen debit account and payment date, review the item count and amount, and complete bank authorisation. Export does not submit or pay.',
    ],
  };
}
