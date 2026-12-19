import type {
  BankExportRenderedFile,
  BankExportSnapshot,
  UobV304LegacyProfile,
} from '@/config/hr/bank-export';

import { exactKeys, object, validateApproval } from './template';
import {
  ascii,
  checkCalendar,
  encode,
  fail,
  requireText,
  validateBankExportSnapshot,
  validDate,
} from './validation';

const ORIGIN_BICS = ['UOVBSGSGXXX', 'FAEASGSGXXX'];
const FORBIDDEN_REFERENCE = /[`~!@#$%^&*_=<>\[\]{}\\|]/;
export const UOB_V304_SOURCE =
  'https://forms.uob.com.sg/secure/forms/business/pdfs/Bulk_FAST_GIRO_with_Advice.pdf';

/** Appendix 3: weighted ASCII bytes including the defined space/zero padding. */
export function uobFieldCheckSummary(value: string): bigint {
  ascii(value, 'UOB checksum input');
  return Array.from(value).reduce(
    (total, char, i) => total + BigInt((i + 1) * char.charCodeAt(0)),
    0n
  );
}
function text(value: string, width: number, field: string) {
  ascii(value, field);
  if (value.length > width) fail(`${field}: exceeds ${width} ASCII bytes`);
  return value.padEnd(width, ' ');
}
function numeric(value: number | bigint, width: number, field: string) {
  const s = value.toString();
  if (!/^\d+$/.test(s) || s.length > width)
    fail(`${field}: exceeds ${width} numeric digits`);
  return s.padStart(width, '0');
}
function reference(value: string, width: number, field: string) {
  if (FORBIDDEN_REFERENCE.test(value))
    fail(`${field}: contains a character prohibited by UOB v3.04`);
  return text(value, width, field);
}

/** Published checksum algorithm; paymentCode 22 is payroll, 20 is payment. */
export function computeUobV304Hash(
  snapshot: BankExportSnapshot,
  paymentCode: 20 | 22 = 22
): string {
  const originBic = text(snapshot.debitBankBic ?? '', 11, 'debitBankBic');
  let hash =
    uobFieldCheckSummary(originBic) +
    uobFieldCheckSummary(text(snapshot.debitAccount, 34, 'debitAccount')) +
    uobFieldCheckSummary(
      text(snapshot.debitAccountName ?? '', 140, 'debitAccountName')
    );
  snapshot.items.forEach((item, index) => {
    const multiplier = BigInt((index % 9) + 1);
    hash +=
      uobFieldCheckSummary(text(item.bankBic, 11, 'bankBic')) +
      uobFieldCheckSummary(text(item.bankAccount, 34, 'bankAccount')) *
        multiplier +
      uobFieldCheckSummary(text(item.employeeName, 140, 'employeeName')) *
        multiplier +
      uobFieldCheckSummary('SGD') +
      uobFieldCheckSummary(numeric(item.amountCents, 18, 'amountCents')) +
      uobFieldCheckSummary('SALA') +
      BigInt(paymentCode) * multiplier;
  });
  return numeric(hash, 16, 'Hash Total');
}

/** Validate saved configuration without a snapshot, current date or bank connection. */
export function parseUobV304Profile(raw: unknown): UobV304LegacyProfile {
  const profile = object(raw, 'uobV304');
  if (
    profile.formatId !== 'uob-giro-payroll-v3.04-legacy' ||
    profile.companyApproved !== true
  )
    fail(
      'UOB v3.04: explicit company approval and the supported formatId are required'
    );
  exactKeys(
    profile as unknown as Record<string, unknown>,
    [
      'formatId',
      'companyApproved',
      'approval',
      'confirmation',
      'creationDate',
      'sequenceNumber',
      'serviceType',
      'holidays',
    ],
    'uobV304'
  );
  validateApproval(profile.approval);
  const confirmation = object(profile.confirmation, 'uobV304.confirmation');
  if (
    confirmation.currentChannelAcceptsLegacy !== true ||
    confirmation.recordPadding1055Confirmed !== true
  )
    fail(
      'UOB v3.04: current channel acceptance and 1055-byte padding interpretation require confirmation'
    );
  exactKeys(
    confirmation,
    [
      'currentChannelAcceptsLegacy',
      'recordPadding1055Confirmed',
      'evidenceReference',
    ],
    'uobV304.confirmation'
  );
  requireText(
    confirmation.evidenceReference,
    'uobV304.confirmation.evidenceReference',
    1000
  );
  validDate(profile.creationDate, 'creationDate');
  if (
    !Number.isSafeInteger(profile.sequenceNumber) ||
    (profile.sequenceNumber as number) < 1 ||
    (profile.sequenceNumber as number) > 99
  )
    fail(
      'UOB sequenceNumber: expected 01-99; reserve uniqueness at the service layer'
    );
  if (profile.serviceType !== 'NORMAL' && profile.serviceType !== 'EXPRESS')
    fail(
      'UOB serviceType: GIRO NORMAL or EXPRESS only; FAST is not supported by this legacy adapter'
    );
  if (!Array.isArray(profile.holidays) || profile.holidays.length > 1000)
    fail('UOB holidays: supply the bank-confirmed calendar');
  profile.holidays.forEach((day) => validDate(day, 'holidays'));
  return JSON.parse(JSON.stringify(profile)) as UobV304LegacyProfile;
}

/** GIRO payroll only, advice disabled. Not a current Infinity certification. */
export function renderUobV304(
  snapshot: BankExportSnapshot,
  rawProfile: UobV304LegacyProfile,
  acknowledged: boolean,
  asOfDate: string
): BankExportRenderedFile {
  if (!acknowledged)
    fail(
      'UOB v3.04: explicit company approval and legacy acknowledgement are required'
    );
  const profile = parseUobV304Profile(rawProfile);
  const totals = validateBankExportSnapshot(snapshot);
  validDate(asOfDate, 'asOfDate');
  if (
    profile.creationDate > asOfDate ||
    snapshot.paymentDate < profile.creationDate
  )
    fail('UOB: invalid creation date/value date ordering');
  checkCalendar(
    snapshot.paymentDate,
    asOfDate,
    profile.serviceType === 'NORMAL' ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6],
    profile.holidays,
    30
  );
  if (!snapshot.debitBankBic || !ORIGIN_BICS.includes(snapshot.debitBankBic))
    fail('UOB originating BIC: expected confirmed 11-byte UOB/FEB BIC');
  if (!/^\d{10}$/.test(snapshot.debitAccount))
    fail('UOB debitAccount: exactly 10 digits required');
  requireText(snapshot.debitAccountName, 'debitAccountName', 140);
  if (
    profile.serviceType === 'EXPRESS' &&
    snapshot.items.some((item) => !ORIGIN_BICS.includes(item.bankBic))
  )
    fail('UOB EXPRESS: every receiving account must use UOB/FEB BIC');
  if (snapshot.items.some((item) => item.bankBic.length !== 11))
    fail(
      'UOB: 11-byte receiving BIC required; branch suffix will not be added automatically'
    );
  if (
    new Set(snapshot.items.map((item) => item.reference)).size !==
    snapshot.items.length
  )
    fail('UOB: End to End IDs must be unique within the batch');
  const fileStem = `UGAI${profile.creationDate.slice(8, 10)}${profile.creationDate.slice(5, 7)}${profile.sequenceNumber.toString().padStart(2, '0')}`;
  function record() {
    const bytes = Array<string>(1055).fill(' ');
    return {
      put(position: number, value: string) {
        if (position < 1 || position + value.length - 1 > 1055)
          fail('UOB record position overflow');
        for (let i = 0; i < value.length; i++)
          bytes[position - 1 + i] = value[i];
      },
      line() {
        return bytes.join('');
      },
    };
  }
  const header = record();
  header.put(1, '1');
  header.put(2, fileStem);
  header.put(12, 'R');
  header.put(13, text(profile.serviceType, 10, 'Service Type'));
  // Processing Mode is selected in the bank portal; the document says this byte is ignored.
  header.put(24, text(snapshot.organisationId ?? '', 12, 'Company ID'));
  header.put(36, text(snapshot.debitBankBic, 11, 'Originating BIC'));
  header.put(47, 'SGD');
  header.put(50, text(snapshot.debitAccount, 34, 'Originating account'));
  header.put(
    84,
    text(snapshot.debitAccountName, 140, 'Originating account name')
  );
  header.put(224, profile.creationDate.replaceAll('-', ''));
  header.put(232, snapshot.paymentDate.replaceAll('-', ''));
  header.put(380, reference(snapshot.reference, 16, 'Bulk Customer Reference'));
  const lines = [header.line()];
  snapshot.items.forEach((item) => {
    const detail = record();
    detail.put(1, '2');
    detail.put(2, text(item.bankBic, 11, 'Receiving BIC'));
    detail.put(13, text(item.bankAccount, 34, 'Receiving account'));
    detail.put(47, text(item.employeeName, 140, 'Receiving name'));
    detail.put(187, 'SGD');
    detail.put(190, numeric(item.amountCents, 18, 'Amount'));
    detail.put(208, reference(item.reference, 35, 'End to End ID'));
    detail.put(278, 'SALA');
    // Advice N is explicitly supported. No emails, addresses or type 4 advice records emitted.
    detail.put(578, 'N');
    lines.push(detail.line());
  });
  const checksum = computeUobV304Hash(snapshot);
  const trailer = record();
  trailer.put(1, '9');
  trailer.put(2, numeric(totals.totalAmountCents, 18, 'Total Amount'));
  trailer.put(20, numeric(totals.itemCount, 7, 'Transaction Count'));
  trailer.put(27, checksum);
  lines.push(trailer.line());
  return {
    fileName: `${fileStem}.txt`,
    content: encode(lines.join('\r\n'), 'ascii', false),
    mimeType: 'text/plain',
    formatId: profile.formatId,
    formatVersion: '3.04 (2016-06-28), company-confirmed GIRO subset',
    recordCount: totals.itemCount,
    totalAmountCents: totals.totalAmountCents,
    checksum,
    warnings: [
      'Legacy BIBPlus v3.04 GIRO payroll only. Current channel acceptance and the ambiguous 1055-byte padding interpretation rely on the recorded company evidence.',
      'No FAST or payment advice. Select the matching GIRO payroll product in the bank portal; export does not authorise, submit or pay.',
    ],
  };
}
