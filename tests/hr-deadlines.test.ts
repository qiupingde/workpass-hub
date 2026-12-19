import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  HrApplication,
  HrDocument,
  HrPerson,
  HrRecord,
} from '../src/config/hr/types';
import {
  collectDeadlines,
  daysUntil,
  groupDeadlines,
} from '../src/lib/hr-deadlines';

const person = (id: string, patch = {}) =>
  ({
    id,
    fullName: id,
    status: 'active',
    passportExpiry: '2026-10-14',
    ...patch,
  }) as HrPerson;
const app = (id: string, patch = {}) =>
  ({
    id,
    personId: 'a',
    status: 'ipa_approved',
    ipaExpiry: '2026-10-13',
    createdAt: 1,
    ...patch,
  }) as HrApplication;
test('issued and administratively closed permits suppress IPA reminders; newer issuance replaces old permit', () => {
  const rows = collectDeadlines(
    [person('a')],
    [
      app('old', {
        status: 'issued',
        issuedOn: '2024-10-01',
        permitExpiry: '2026-10-01',
      }),
      app('new', {
        status: 'closed',
        issuedOn: '2026-10-02',
        permitExpiry: '2028-10-01',
      }),
    ],
    []
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['passport:a', 'wp:new']
  );
  assert.equal(
    rows.some((row) => row.kind === 'ipa'),
    false
  );
});
test('same-day deadline is upcoming; grouping preserves distinct materials and source links', () => {
  const record = {
    id: 'cert',
    personId: 'a',
    kind: 'certificate',
    title: 'Safety certificate',
    endOn: '2026-10-13',
  } as HrRecord;
  const people = [person('a'), person('inactive', { status: 'inactive' })];
  const rows = collectDeadlines(people, [app('pending')], [record]);
  const groups = groupDeadlines(rows, people);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 3);
  assert.equal(groups[0].nearest.date, '2026-10-13');
  assert.deepEqual(rows.find((row) => row.kind === 'certificate')?.source, {
    type: 'record',
    id: 'cert',
  });
  assert.equal(daysUntil('2026-10-14', '2026-10-14'), 0);
  assert.equal(daysUntil('2026-10-13', '2026-10-14'), -1);
});
test('rejected, withdrawn and unissued closed applications are excluded; a newer permit saved without expiry keeps the previous permit reminder and never resurrects old IPA', () => {
  const rows = collectDeadlines(
    [person('a')],
    [
      app('rejected', { status: 'rejected' }),
      app('closed', { status: 'closed' }),
      app('old', {
        status: 'issued',
        issuedOn: '2024-01-01',
        permitExpiry: '2026-10-01',
      }),
      app('new', {
        status: 'issued',
        issuedOn: '2026-01-01',
        permitExpiry: null,
      }),
    ],
    []
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['wp:old', 'passport:a']
  );
});
test('a typed issue date on an unissued application neither suppresses the IPA reminder nor replaces the held permit', () => {
  const rows = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [
      app('held', {
        status: 'card_received',
        issuedOn: '2024-01-01',
        permitExpiry: '2026-12-01',
      }),
      app('pending', {
        status: 'submitted',
        issuedOn: '2026-10-20',
        permitExpiry: '2028-10-19',
        ipaExpiry: '2026-11-15',
        createdAt: 2,
      }),
    ],
    []
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['ipa:pending', 'wp:held']
  );
});
const record = (id: string, patch: Partial<HrRecord> = {}) =>
  ({
    id,
    personId: 'a',
    kind: 'insurance',
    title: 'Medical insurance',
    endOn: '2026-06-30',
    detailsJson: '{}',
    ...patch,
  }) as HrRecord;
test('a renewed insurance, PCP or CSOC record supersedes the old one; unrelated policies keep reminding', () => {
  const rows = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [],
    [
      record('policyA'),
      record('policyB', {
        endOn: '2027-06-30',
        detailsJson: JSON.stringify({ supersedesRecordId: 'policyA' }),
      }),
      record('accident', { title: 'Personal accident', endOn: '2026-08-01' }),
      record('pcpOld', { kind: 'pcp', title: 'PCP', endOn: '2026-01-01' }),
      record('pcpNew', {
        kind: 'pcp',
        title: 'PCP',
        endOn: '2028-01-01',
        detailsJson: JSON.stringify({ supersedesRecordId: 'pcpOld' }),
      }),
      record('csocOld', {
        kind: 'certificate',
        title: 'CSOC',
        endOn: '2026-03-01',
      }),
      record('csocNew', {
        kind: 'certificate',
        title: 'CSOC (renewed)',
        endOn: '2030-03-01',
        detailsJson: JSON.stringify({ supersedesRecordId: 'csocOld' }),
      }),
    ]
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['record:accident', 'record:policyB', 'record:pcpNew', 'record:csocNew']
  );
});
test('legacy cycles and cross-person links do not suppress valid expiry reminders', () => {
  const rows = collectDeadlines(
    [
      person('a', { passportExpiry: null }),
      person('b', { passportExpiry: null }),
    ],
    [],
    [
      record('cycleA', {
        detailsJson: JSON.stringify({ supersedesRecordId: 'cycleB' }),
      }),
      record('cycleB', {
        detailsJson: JSON.stringify({ supersedesRecordId: 'cycleA' }),
      }),
      record('foreignLink', {
        personId: 'b',
        detailsJson: JSON.stringify({ supersedesRecordId: 'independent' }),
      }),
      record('independent'),
      record('old'),
      record('replacement', {
        detailsJson: JSON.stringify({ supersedesRecordId: 'old' }),
      }),
    ]
  );
  const ids = new Set(rows.map((row) => row.id));
  for (const id of [
    'cycleA',
    'cycleB',
    'foreignLink',
    'independent',
    'replacement',
  ])
    assert.ok(ids.has('record:' + id), id);
  assert.equal(ids.has('record:old'), false);
});

test('corrupt cross-company and cross-kind links do not hide deadlines', () => {
  const rows = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [],
    [
      record('own', { companyId: 'company-a' }),
      record('crossCompany', {
        companyId: 'company-b',
        detailsJson: JSON.stringify({ supersedesRecordId: 'own' }),
      }),
      record('crossKind', {
        companyId: 'company-a',
        kind: 'pcp',
        detailsJson: JSON.stringify({ supersedesRecordId: 'own' }),
      }),
      record('selfCycle', {
        companyId: 'company-a',
        detailsJson: JSON.stringify({ supersedesRecordId: 'selfCycle' }),
      }),
    ]
  );
  const ids = new Set(rows.map((row) => row.id));
  for (const id of ['own', 'crossCompany', 'crossKind', 'selfCycle'])
    assert.ok(ids.has('record:' + id), id);
});

const doc = (id: string, patch: Partial<HrDocument> = {}) =>
  ({
    id,
    personId: 'a',
    kind: 'contract',
    filename: id + '.pdf',
    supersedesId: null,
    expiresOn: '2027-01-31',
    ...patch,
  }) as HrDocument;
test('uploaded document expiry dates remind unless replaced or already tracked by a record', () => {
  const rows = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [],
    [record('bond', { kind: 'security_bond', endOn: '2027-05-01' })],
    [
      doc('contract'),
      doc('policyV1', { kind: 'insurance', expiresOn: '2026-06-30' }),
      doc('policyV2', {
        kind: 'insurance',
        expiresOn: '2027-06-30',
        supersedesId: 'policyV1',
      }),
      doc('bondScan', {
        kind: 'security_bond',
        expiresOn: '2027-05-01',
        sourceType: 'record',
        sourceId: 'bond',
      }),
      doc('passportScan', { kind: 'passport', expiresOn: '2031-02-02' }),
      doc('medical', { kind: 'medical', expiresOn: '2026-01-01' }),
    ]
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['document:contract', 'record:bond', 'document:policyV2', 'passport:a']
  );
  // Without a person passport expiry the latest passport scan is tracked.
  assert.deepEqual(rows.find((row) => row.kind === 'passport')?.source, {
    type: 'document',
    id: 'passportScan',
  });
});
test('an unrelated policy document is not hidden by a later record of the same kind', () => {
  const rows = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [],
    [record('health', { endOn: '2028-01-01' })],
    [doc('accident', { kind: 'insurance', expiresOn: '2027-01-01' })]
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['document:accident', 'record:health']
  );
});
test('document replacement retains deadlines until a valid dated successor exists', () => {
  const old = doc('old', { expiresOn: '2027-01-01' });
  const undated = doc('undated', { supersedesId: 'old', expiresOn: null });
  const ids = (documents: HrDocument[]) =>
    collectDeadlines(
      [person('a', { passportExpiry: null })],
      [],
      [],
      documents
    ).map((row) => row.id);
  assert.deepEqual(ids([old, undated]), ['document:old']);
  assert.deepEqual(
    ids([
      old,
      undated,
      doc('dated', { supersedesId: 'undated', expiresOn: '2028-01-01' }),
    ]),
    ['document:dated']
  );
  const cycleA = doc('cycle-a', { supersedesId: 'cycle-b' });
  const cycleB = doc('cycle-b', { supersedesId: 'cycle-a' });
  assert.deepEqual(ids([cycleA, cycleB]), [
    'document:cycle-a',
    'document:cycle-b',
  ]);
  for (const patch of [
    { personId: 'other' },
    { companyId: 'other' },
    { kind: 'insurance' },
    { applicationId: 'other' },
    { sourceType: 'record', sourceId: 'other' },
  ]) {
    const result = ids([
      old,
      doc('invalid', { ...patch, supersedesId: 'old' }),
    ]);
    assert.ok(result.includes('document:old'), JSON.stringify(patch));
  }
});
test('renewal suppresses its old attached document only when the replacement has an expiry', () => {
  const old = record('old', { endOn: '2027-01-01' });
  const attachment = doc('old-scan', {
    kind: 'insurance',
    expiresOn: '2027-01-01',
    sourceType: 'record',
    sourceId: 'old',
  });
  const replacement = record('new', {
    endOn: '2028-01-01',
    detailsJson: JSON.stringify({ supersedesRecordId: 'old' }),
  });
  const withExpiry = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [],
    [old, replacement],
    [attachment]
  );
  assert.deepEqual(
    withExpiry.map((row) => row.id),
    ['record:new']
  );
  const withoutExpiry = collectDeadlines(
    [person('a', { passportExpiry: null })],
    [],
    [old, { ...replacement, endOn: null }],
    [attachment]
  );
  assert.deepEqual(
    withoutExpiry.map((row) => row.id),
    ['record:old']
  );
});
test('the person passport expiry is authoritative over passport records and scans', () => {
  const rows = collectDeadlines(
    [person('a', { passportExpiry: '2030-01-01' })],
    [],
    [record('pp', { kind: 'passport', endOn: '2029-01-01' })],
    [doc('scan', { kind: 'passport', expiresOn: '2028-01-01' })]
  );
  assert.deepEqual(
    rows.map((row) => [row.id, row.date]),
    [['passport:a', '2030-01-01']]
  );
});
