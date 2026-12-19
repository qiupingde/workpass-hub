import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { leaveEligibilityBlockerKey } from '../src/blocks/hr/leave-workspace/eligibility-blocker';

test('eligibility blocker labels preserve unknown messages and match Android resources', async () => {
  const cases = [
    [
      'This leave policy does not apply to you.',
      'leaveEligibilityScope',
      'leave_eligibility_scope',
    ],
    [
      'Confirmed employment must cover the requested leave dates.',
      'leaveEligibilityEmployment',
      'leave_eligibility_employment',
    ],
    [
      'The policy waiting period has not been completed for these dates.',
      'leaveEligibilityWaiting',
      'leave_eligibility_waiting',
    ],
  ];
  cases.push(
    [
      'Insufficient leave balance.',
      'leaveBlockerInsufficientBalance',
      'leave_blocker_insufficient_balance',
    ],
    [
      'Insufficient leave balance for a required year.',
      'leaveBlockerInsufficientYearBalance',
      'leave_blocker_insufficient_year_balance',
    ],
    [
      'Publish an approval workflow before submitting policy-based leave.',
      'leaveBlockerWorkflowNotPublished',
      'leave_blocker_workflow_not_published',
    ]
  );
  assert.equal(
    leaveEligibilityBlockerKey(
      'Translated server message',
      'insufficient_balance'
    ),
    'leaveBlockerInsufficientBalance'
  );
  assert.equal(
    leaveEligibilityBlockerKey(
      'Translated server message',
      'workflow_not_published'
    ),
    'leaveBlockerWorkflowNotPublished'
  );
  const server = await readFile(
    'src/modules/hr/leave-management/preview.ts',
    'utf8'
  );
  for (const [message, key] of cases) {
    assert.ok(server.includes(message));
    assert.equal(leaveEligibilityBlockerKey(message), key);
  }
  assert.equal(
    leaveEligibilityBlockerKey('An unknown server message.'),
    undefined
  );
  assert.equal(
    leaveEligibilityBlockerKey('A changed server message.', 'waiting_period'),
    'leaveEligibilityWaiting'
  );
  assert.equal(
    leaveEligibilityBlockerKey('An unknown server message.', 'future_code'),
    undefined
  );
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = await readFile(
      `mobile/android/app/src/main/res/${folder}/leave_eligibility_labels.xml`,
      'utf8'
    );
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const [, key, resource] of cases) {
      const value = xml.match(
        new RegExp(`<string name="${resource}">([^<]+)</string>`)
      )?.[1];
      assert.ok(value, `${locale}:${resource}`);
      assert.equal(
        value.replaceAll('&amp;', '&').replaceAll("\\'", "'"),
        messages[`hr.leaveManagement.${key}`]
      );
    }
  }
});
