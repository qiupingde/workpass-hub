import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  leaveBalanceAmountKey,
  leaveLedgerLabelKey,
  leavePreviewAccountingKey,
  revocationShowsQuotaRefund,
  unlimitedRevocationCopyKey,
} from '../src/blocks/hr/leave-workspace/accounting-copy';

test('unlimited leave explains tracked pending time, while quota-backed and old records keep their original wording', () => {
  assert.equal(leavePreviewAccountingKey('unlimited'), 'unlimitedUsageNote');
  assert.equal(leavePreviewAccountingKey(undefined), 'reservedOnSubmit');
  assert.equal(
    leaveBalanceAmountKey('unlimited', 'reserved'),
    'unlimitedPending'
  );
  assert.equal(leaveBalanceAmountKey(undefined, 'reserved'), 'reserved');
  for (const kind of ['reserve', 'use', 'release', 'reverse_used'])
    assert.equal(
      leaveLedgerLabelKey('unlimited', kind),
      'unlimitedLedgerKind.' + kind
    );
  assert.equal(leaveLedgerLabelKey(undefined, 'use'), 'ledgerKind.use');
});
test('revocation copy distinguishes unlimited usage reversal from quota refunds', () => {
  assert.equal(revocationShowsQuotaRefund('unlimited'), false);
  assert.equal(revocationShowsQuotaRefund(undefined), true);
  assert.equal(
    unlimitedRevocationCopyKey('pending'),
    'unlimitedRevocationPending'
  );
  assert.equal(
    unlimitedRevocationCopyKey('approved'),
    'unlimitedRevocationApproved'
  );
  assert.equal(
    unlimitedRevocationCopyKey('rejected'),
    'unlimitedRevocationStopped'
  );
});
test('all eight languages have nonempty usage-not-quota labels for both clients', async () => {
  const keys = [
    'unlimitedUsageNote',
    'unlimitedPending',
    'unlimitedUsageLedger',
    'unlimitedLedgerKind.reserve',
    'unlimitedLedgerKind.use',
    'unlimitedLedgerKind.release',
    'unlimitedLedgerKind.reverse_used',
  ];
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const dictionary = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const k of keys)
      assert.ok(dictionary['hr.leaveManagement.' + k], `${locale} ${k}`);
    for (const k of [
      'unlimitedRevocationIntro',
      'unlimitedRevocationPending',
      'unlimitedRevocationApproved',
      'unlimitedRevocationStopped',
      'revocationGeneralHelp',
    ])
      assert.ok(dictionary['hr.entitlements.' + k], `${locale} ${k}`);
    const folder = locale === 'en' ? 'values' : 'values-' + locale;
    const xml = await readFile(
      `mobile/android/app/src/main/res/${folder}/strings.xml`,
      'utf8'
    );
    for (const name of [
      'leave_unlimited_usage_note',
      'leave_unlimited_pending',
      'leave_limited_quota_note',
      'leave_unlimited_revocation_pending',
      'leave_unlimited_revocation_approved',
      'leave_unlimited_revocation_stopped',
      'leave_revocation_action_note',
    ])
      assert.match(xml, new RegExp(`<string name="${name}">[^<]+</string>`));
  }
  const en = JSON.parse(await readFile('messages/en.json', 'utf8'));
  assert.match(en['hr.leaveManagement.unlimitedUsageNote'], /pending minutes/i);
  assert.match(
    en['hr.leaveManagement.unlimitedUsageNote'],
    /does not deduct a finite quota/i
  );
});
