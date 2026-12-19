import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BANK_EXPORT_BANKS,
  type BankExportSnapshot,
  type BankExportTemplateProfile,
  type MaybankApsProfile,
  type UobV304LegacyProfile,
} from '../src/config/hr/bank-export';
import {
  BankExportValidationError,
  computeUobV304Hash,
  parseBankExportFormatProfile,
  parseMaybankApsProfile,
  parseUobV304Profile,
  renderBankExport,
  uobFieldCheckSummary,
  validateBankExportSnapshot,
} from '../src/modules/hr/bank-export/formats';

const asOfDate = '2026-10-26';
const approval = {
  approvedBy: 'test-company-reviewer',
  approvedAt: '2026-10-26T01:00:00Z',
  source: 'fictional-test-specification-record',
};
function snapshot(): BankExportSnapshot {
  return {
    batchId: 'BATCH001',
    paymentDate: '2026-10-27',
    debitAccount: '0012345678',
    debitAccountName: 'TEST EMPLOYER PTE LTD',
    debitBankBic: 'UOVBSGSGXXX',
    organisationId: 'TESTORG',
    reference: 'OCT2026',
    items: [
      {
        instructionId: 'instruction-1',
        payrollId: 'payroll-1',
        employeeName: 'TAN MEI',
        bankBic: 'DBSSSGSGXXX',
        bankAccount: '000123456',
        amountCents: 123456,
        reference: 'PAY001',
      },
      {
        instructionId: 'instruction-2',
        payrollId: 'payroll-2',
        employeeName: 'LEE JIN',
        bankBic: 'OCBCSGSGXXX',
        bankAccount: '000987654',
        amountCents: 405,
        reference: 'PAY002',
      },
    ],
  };
}
function csvProfile(): BankExportTemplateProfile {
  return {
    bankId: 'DBS',
    templateId: 'fictional-company-csv',
    specVersion: 'fixture-1',
    companyApproved: true,
    approval,
    format: {
      kind: 'csv',
      encoding: 'ascii',
      lineEnding: 'CRLF',
      bom: false,
      finalNewline: true,
      fileNamePattern: 'PAY_{paymentDate}_{batchId}.csv',
      delimiter: ',',
      quote: 'rfc4180',
      header: [
        { literal: 'ACCOUNT' },
        { literal: 'NAME' },
        { literal: 'AMOUNT' },
      ],
      itemFields: [
        { source: 'item.bankAccount', characters: 'digits' },
        { source: 'item.employeeName', maxBytes: 140 },
        { source: 'item.amountCents', format: 'amount-decimal' },
      ],
      trailer: [
        { literal: 'TOTAL' },
        { source: 'itemCount' },
        { source: 'totalAmountCents', format: 'amount-decimal' },
      ],
    },
  };
}
function uobProfile(): UobV304LegacyProfile {
  return {
    formatId: 'uob-giro-payroll-v3.04-legacy',
    companyApproved: true,
    approval,
    confirmation: {
      currentChannelAcceptsLegacy: true,
      recordPadding1055Confirmed: true,
      evidenceReference: 'fictional-test-bank-confirmation-not-production',
    },
    creationDate: asOfDate,
    sequenceNumber: 1,
    serviceType: 'NORMAL',
    holidays: [],
  };
}
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
function reject(fn: () => unknown, pattern: RegExp) {
  assert.throws(
    fn,
    (e: unknown) =>
      e instanceof BankExportValidationError && pattern.test(e.message)
  );
}

test('legacy profile parsers validate saved JSON without a snapshot or current-date rule', () => {
  const uob = { ...uobProfile(), creationDate: '2028-01-01' };
  assert.deepEqual(parseUobV304Profile(uob), uob);
  for (const raw of [null, [], {}, 'not-an-object']) {
    reject(
      () => parseUobV304Profile(raw),
      /plain JSON object|supported formatId/
    );
    reject(
      () => parseMaybankApsProfile(raw),
      /plain JSON object|company approval/
    );
  }
  reject(() => parseUobV304Profile({ ...uob, sequenceNumber: 0 }), /01-99/);
  reject(
    () => parseUobV304Profile({ ...uob, creationDate: '2028-02-30' }),
    /invalid calendar date/
  );
  reject(
    () => parseUobV304Profile({ ...uob, serviceType: 'FAST' }),
    /GIRO NORMAL or EXPRESS/
  );
  reject(
    () =>
      parseUobV304Profile({
        ...uob,
        confirmation: { ...uob.confirmation, evidenceReference: '' },
      }),
    /required text/
  );
  reject(
    () => parseUobV304Profile({ ...uob, extra: true }),
    /unsupported property/
  );
  const maybank: MaybankApsProfile = {
    formatId: 'maybank-aps-standard-2018-ascii',
    companyApproved: true,
    approval,
    confirmation: {
      currentChannelAcceptsFormat: true,
      asciiCrlfConfirmed: true,
      evidenceReference: 'synthetic-evidence',
    },
    fileName: 'QA2028.txt',
  };
  assert.deepEqual(parseMaybankApsProfile(maybank), maybank);
  reject(
    () => parseMaybankApsProfile({ ...maybank, confirmation: [] }),
    /plain JSON object/
  );
  reject(
    () => parseMaybankApsProfile({ ...maybank, fileName: '../QA.txt' }),
    /filename/
  );
  reject(
    () =>
      parseMaybankApsProfile({
        ...maybank,
        confirmation: { ...maybank.confirmation, code: 'eval()' },
      }),
    /unsupported property/
  );
});

test('all seven payment banks are registered but unconfigured banks cannot export', () => {
  assert.equal(BANK_EXPORT_BANKS.length, 7);
  assert.equal(new Set(BANK_EXPORT_BANKS.map((bank) => bank.id)).size, 7);
  for (const bank of BANK_EXPORT_BANKS) {
    assert.equal(bank.readiness, 'requires_bank_confirmation');
    reject(
      () =>
        renderBankExport({ bankId: bank.id, snapshot: snapshot(), asOfDate }),
      /No company-approved format/
    );
  }
});
test('approved CSV renders exact cents, CRLF, quotes and leading-zero account numbers', () => {
  const s = snapshot();
  s.items[0].employeeName = 'TAN "MEI", ANN';
  const file = renderBankExport({
    bankId: 'DBS',
    snapshot: s,
    formatProfile: csvProfile(),
    asOfDate,
  });
  assert.equal(file.fileName, 'PAY_20261027_BATCH001.csv');
  assert.equal(
    decode(file.content),
    'ACCOUNT,NAME,AMOUNT\r\n000123456,"TAN ""MEI"", ANN",1234.56\r\n000987654,LEE JIN,4.05\r\nTOTAL,2,1238.61\r\n'
  );
  assert.equal(file.totalAmountCents, 123861);
  assert.equal(file.recordCount, 2);
});
test('template validation rejects code, arbitrary traversal, unknown properties and unapproved profiles', () => {
  const p = csvProfile();
  reject(
    () => parseBankExportFormatProfile({ ...p, companyApproved: false }),
    /approval/
  );
  reject(() => parseBankExportFormatProfile(p, 'UOB'), /selected bank/);
  reject(
    () => parseBankExportFormatProfile({ ...p, transform: 'eval(input)' }),
    /unsupported property/
  );
  reject(
    () =>
      parseBankExportFormatProfile({
        ...p,
        format: { ...p.format, itemFields: [{ source: 'process.env' }] },
      }),
    /unsupported field source/
  );
  reject(
    () =>
      parseBankExportFormatProfile(
        JSON.stringify({ ...p, format: { ...p.format, pattern: '.*' } })
      ),
    /unsupported property/
  );
  reject(() => parseBankExportFormatProfile('{bad json'), /invalid JSON/);
  reject(
    () =>
      parseBankExportFormatProfile(
        JSON.parse(
          JSON.stringify(p).replace(
            '"companyApproved":true',
            '"companyApproved":true,"__proto__":{}'
          )
        )
      ),
    /unsupported property/
  );
});
test('profile requires the actual beneficiary account and amount, complete widths and safe filenames', () => {
  const p = csvProfile();
  reject(
    () =>
      parseBankExportFormatProfile({
        ...p,
        format: { ...p.format, itemFields: [{ literal: 'not-a-payment' }] },
      }),
    /account and payment amount/
  );
  reject(
    () =>
      parseBankExportFormatProfile({
        ...p,
        format: { ...p.format, fileNamePattern: '../pay.csv' },
      }),
    /unsafe filename/
  );
  const s = snapshot();
  s.batchId = '../../elsewhere';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: p,
        asOfDate,
      }),
    /Filename/
  );
});
test('amounts, duplicate instructions and calendar dates are blocked without rounding or repair', () => {
  for (const amount of [
    0,
    -1,
    1.1,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    const s = snapshot();
    s.items[0].amountCents = amount;
    reject(() => validateBankExportSnapshot(s), /positive safe integer/);
  }
  const over = snapshot();
  over.items[0].amountCents = Number.MAX_SAFE_INTEGER;
  reject(() => validateBankExportSnapshot(over), /exact integer range/);
  const duplicate = snapshot();
  duplicate.items[1].instructionId = duplicate.items[0].instructionId;
  reject(() => validateBankExportSnapshot(duplicate), /duplicate instruction/);
  const badDate = snapshot();
  badDate.paymentDate = '2026-02-30';
  reject(() => validateBankExportSnapshot(badDate), /invalid calendar date/);
  const pastDate = snapshot();
  pastDate.paymentDate = '2026-10-25';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: pastDate,
        formatProfile: csvProfile(),
        asOfDate,
      }),
    /precede/
  );
});
test('invalid account, BIC, whitespace, unsupported characters and formula-like names require correction', () => {
  for (const account of ['12-345', '１２３', '123 45']) {
    const s = snapshot();
    s.items[0].bankAccount = account;
    reject(() => validateBankExportSnapshot(s), /digits as text/);
  }
  const s = snapshot();
  s.items[0].bankBic = 'dbsssgsgxxx';
  reject(() => validateBankExportSnapshot(s), /uppercase Singapore BIC/);
  s.items[0].bankBic = 'DBSSSGSGXXX';
  s.items[0].employeeName = '王美';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: csvProfile(),
        asOfDate,
      }),
    /ASCII/
  );
  s.items[0].employeeName = '=SUM(A1)';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: csvProfile(),
        asOfDate,
      }),
    /formula-like/
  );
  s.items[0].employeeName = ' TAN MEI';
  reject(() => validateBankExportSnapshot(s), /whitespace/);
});
test('unquoted CSV, field byte limits, maximum item count and explicit calendar rules block invalid output', () => {
  const p = csvProfile();
  p.format.quote = 'none';
  const s = snapshot();
  s.items[0].employeeName = 'TAN, MEI';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: p,
        asOfDate,
      }),
    /without CSV quoting/
  );
  p.format.quote = 'rfc4180';
  p.format.itemFields[1].maxBytes = 3;
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: snapshot(),
        formatProfile: p,
        asOfDate,
      }),
    /byte length/
  );
  const c = csvProfile();
  c.format.maxItems = 1;
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: snapshot(),
        formatProfile: c,
        asOfDate,
      }),
    /template limit/
  );
  c.format.maxItems = 2;
  c.format.holidays = ['2026-10-27'];
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: snapshot(),
        formatProfile: c,
        asOfDate,
      }),
    /bank holiday/
  );
});
test('fixed-width JSON template counts UTF-8 bytes and never truncates a name', () => {
  const p = csvProfile();
  p.format = {
    kind: 'fixed-width',
    encoding: 'utf-8',
    lineEnding: 'LF',
    bom: false,
    finalNewline: false,
    fileNamePattern: 'PAY.txt',
    recordLength: 28,
    itemFields: [
      { source: 'item.bankAccount', width: 12 },
      { source: 'item.employeeName', width: 8 },
      {
        source: 'item.amountCents',
        format: 'cents',
        width: 8,
        align: 'right',
        pad: '0',
      },
    ],
  };
  const s = snapshot();
  s.items[0].employeeName = '王美';
  const file = renderBankExport({
    bankId: 'DBS',
    snapshot: s,
    formatProfile: p,
    asOfDate,
  });
  assert.equal(file.content.length, 57);
  assert.equal(
    decode(file.content).split('\n')[0],
    '000123456   王美  00123456'
  );
  s.items[0].employeeName = '王美美';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: p,
        asOfDate,
      }),
    /fixed field width/
  );
  p.format.recordLength = 29;
  reject(() => parseBankExportFormatProfile(p), /do not match recordLength/);
});
test('malformed Unicode is rejected instead of being replaced while encoding', () => {
  const s = snapshot();
  s.items[0].employeeName = 'TAN\uD800';
  const p = csvProfile();
  p.format.encoding = 'utf-8';
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: p,
        asOfDate,
      }),
    /malformed Unicode/
  );
});
test('BOM and file-size limits are explicit, with no partially returned artifact', () => {
  const p = csvProfile();
  p.format.encoding = 'utf-8';
  p.format.bom = true;
  const file = renderBankExport({
    bankId: 'DBS',
    snapshot: snapshot(),
    formatProfile: p,
    asOfDate,
  });
  assert.deepEqual(Array.from(file.content.slice(0, 3)), [239, 187, 191]);
  p.format.maxFileBytes = file.content.length - 1;
  reject(
    () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: snapshot(),
        formatProfile: p,
        asOfDate,
      }),
    /file-size limit/
  );
  p.format.encoding = 'ascii';
  reject(() => parseBankExportFormatProfile(p), /BOM requires UTF-8/);
});
test('parallel render requests are deterministic and do not change shared snapshots or profiles', async () => {
  const s = snapshot();
  const p = csvProfile();
  const original = JSON.stringify({ s, p });
  const files = await Promise.all(
    Array.from({ length: 20 }, async () =>
      renderBankExport({
        bankId: 'DBS',
        snapshot: s,
        formatProfile: p,
        asOfDate,
      })
    )
  );
  assert.equal(new Set(files.map((f) => decode(f.content))).size, 1);
  assert.equal(JSON.stringify({ s, p }), original);
});
test('UOB published ASCII checksum field example is reproduced', () => {
  assert.equal(uobFieldCheckSummary('UOVBSGSGXXX'), 5395n);
  assert.equal(uobFieldCheckSummary('000000000000120000'), 8249n);
  const s = snapshot();
  s.debitAccount = '1013320075';
  s.debitAccountName = 'ABC SINGAPORE PTE LTD';
  s.items = [
    {
      instructionId: '1',
      payrollId: '1',
      employeeName: 'Tan Ah Kow',
      bankBic: 'DBSSSGSGXXX',
      bankAccount: '301234567',
      amountCents: 120000,
      reference: 'PAY1',
    },
    {
      instructionId: '2',
      payrollId: '2',
      employeeName: 'Ronald Lee',
      bankBic: 'OCBCSGSGXXX',
      bankAccount: '50140399867195',
      amountCents: 240050,
      reference: 'PAY2',
    },
    {
      instructionId: '3',
      payrollId: '3',
      employeeName: 'Susan Wong Sui Cheng',
      bankBic: 'HSBCSGSGXXX',
      bankAccount: '234908439123',
      amountCents: 321030,
      reference: 'PAY3',
    },
  ];
  // Published example total 2,459,872 uses COMM/BONU/COMM (764/798/764),
  // payment code 20. SALA is 701; payroll code 22 adds 2*(1+2+3).
  assert.equal(computeUobV304Hash(s), '0000000002459661');
});
test('UOB legacy is gated and renders full 1055-byte GIRO records, correct naming and trailer', () => {
  const s = snapshot();
  const p = uobProfile();
  reject(
    () =>
      renderBankExport({ bankId: 'UOB', snapshot: s, uobV304: p, asOfDate }),
    /legacy acknowledgement/
  );
  reject(
    () =>
      renderBankExport({
        bankId: 'UOB',
        snapshot: s,
        uobV304: {
          ...p,
          confirmation: {
            ...p.confirmation,
            recordPadding1055Confirmed: false,
          },
        } as unknown as UobV304LegacyProfile,
        legacyUobAcknowledged: true,
        asOfDate,
      }),
    /padding interpretation/
  );
  const result = renderBankExport({
    bankId: 'UOB',
    snapshot: s,
    uobV304: p,
    legacyUobAcknowledged: true,
    asOfDate,
  });
  assert.equal(result.fileName, 'UGAI261001.txt');
  const records = decode(result.content).split('\r\n');
  assert.equal(records.length, 4);
  for (const record of records) assert.equal(record.length, 1055);
  assert.equal(records[0].slice(1, 11), 'UGAI261001');
  assert.equal(records[0][11], 'R');
  assert.equal(records[0].slice(12, 22), 'NORMAL    ');
  assert.equal(records[0].slice(223, 239), '2026102620261027');
  assert.equal(records[1].slice(12, 46), '000123456'.padEnd(34));
  assert.equal(records[1].slice(189, 207), '000000000000123456');
  assert.equal(records[1].slice(277, 281), 'SALA');
  assert.equal(records[1][577], 'N');
  assert.equal(records[3].slice(1, 19), '000000000000123861');
  assert.equal(records[3].slice(19, 26), '0000002');
  assert.equal(records[3].slice(26, 42), result.checksum);
  assert.ok(!decode(result.content).endsWith('\r\n'));
  assert.match(result.warnings.join(' '), /ambiguous 1055-byte/);
});
test('UOB rejects references, unconfirmed BIC length, sequence overflow, closed dates and EXPRESS cross-bank', () => {
  const run = (s: BankExportSnapshot, p = uobProfile()) =>
    renderBankExport({
      bankId: 'UOB',
      snapshot: s,
      uobV304: p,
      legacyUobAcknowledged: true,
      asOfDate,
    });
  let s = snapshot();
  s.reference = 'PAY_2026';
  reject(() => run(s), /prohibited/);
  s = snapshot();
  s.items[0].bankBic = 'DBSSSGSG';
  reject(() => run(s), /11-byte/);
  reject(
    () => run(snapshot(), { ...uobProfile(), sequenceNumber: 100 }),
    /01-99/
  );
  s = snapshot();
  s.paymentDate = '2026-11-01';
  reject(() => run(s), /weekday/);
  reject(
    () => run(snapshot(), { ...uobProfile(), serviceType: 'EXPRESS' }),
    /every receiving account/
  );
  reject(
    () => run(snapshot(), { ...uobProfile(), holidays: ['2026-10-27'] }),
    /bank holiday/
  );
  s = snapshot();
  s.items[0].reference = 'A'.repeat(36);
  reject(() => run(s), /35 ASCII/);
});
test('Maybank standard APS+ confirmed ASCII subset has six fields, blank branch and no header', () => {
  const p: MaybankApsProfile = {
    formatId: 'maybank-aps-standard-2018-ascii',
    companyApproved: true,
    approval,
    confirmation: {
      currentChannelAcceptsFormat: true,
      asciiCrlfConfirmed: true,
      evidenceReference: 'fictional-test-channel-confirmation',
    },
    fileName: 'APS202610.txt',
  };
  const s = snapshot();
  const result = renderBankExport({
    bankId: 'MAYBANK',
    snapshot: s,
    maybankAps: p,
    asOfDate,
  });
  assert.equal(
    decode(result.content),
    'DBSSSGSGXXX,,000123456,1234.56,TAN MEI,PAY001\r\nOCBCSGSGXXX,,000987654,4.05,LEE JIN,PAY002\r\n'
  );
  assert.match(
    result.warnings.join(' '),
    /field lengths.*not publicly verified/
  );
  assert.match(result.warnings.join(' '), /no debit account or value date/);
  reject(
    () =>
      renderBankExport({
        bankId: 'MAYBANK',
        snapshot: s,
        maybankAps: {
          ...p,
          confirmation: { ...p.confirmation, asciiCrlfConfirmed: false },
        } as unknown as MaybankApsProfile,
        asOfDate,
      }),
    /ASCII\/CRLF/
  );
  reject(
    () =>
      renderBankExport({
        bankId: 'MAYBANK',
        snapshot: s,
        maybankAps: { ...p, fileName: 'A'.repeat(17) + '.txt' },
        asOfDate,
      }),
    /20 characters/
  );
  s.items[0].employeeName = 'TAN, MEI';
  reject(
    () =>
      renderBankExport({
        bankId: 'MAYBANK',
        snapshot: s,
        maybankAps: p,
        asOfDate,
      }),
    /cannot be exported/
  );
  s.items[0].employeeName = '王美';
  reject(
    () =>
      renderBankExport({
        bankId: 'MAYBANK',
        snapshot: s,
        maybankAps: p,
        asOfDate,
      }),
    /ASCII/
  );
});
