import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseLeaveCapabilities } from '../src/blocks/hr/leave-workspace/capabilities';

const roster = {
  companyId: 'c',
  userId: 'u',
  supportedFormats: ['fixed-v1', 'roster-v2'],
  selectedFormat: 'roster-v2',
  roster: { read: true, submit: true, review: false },
  rosterPolicyIds: ['p'],
};
test('leave negotiation binds identity and fails closed for inconsistent capabilities', () => {
  assert.equal(parseLeaveCapabilities(roster, 'c', 'u').roster.submit, true);
  for (const value of [
    { ...roster, companyId: 'other' },
    { ...roster, userId: 'other' },
    { ...roster, rosterPolicyIds: [] },
    { ...roster, roster: { read: false, submit: true } },
    { ...roster, supportedFormats: ['fixed-v1'] },
  ])
    assert.throws(() => parseLeaveCapabilities(value, 'c', 'u'));
  assert.equal(
    parseLeaveCapabilities(
      {
        supportedFormats: ['fixed-v1'],
        selectedFormat: 'fixed-v1',
        roster: { read: false, submit: false },
      },
      'c',
      'u'
    ).roster.read,
    false
  );
  assert.equal(
    parseLeaveCapabilities({ ...roster, selectedFormat: 'fixed-v1' }, 'c', 'u')
      .roster.read,
    false
  );
  assert.deepEqual(
    parseLeaveCapabilities(
      {
        ...roster,
        roster: {
          read: true,
          submit: false,
          review: false,
          revocationReview: true,
        },
        rosterPolicyIds: [],
      },
      'c',
      'u'
    ).roster,
    { read: true, submit: false, review: false, revocationReview: true }
  );
  assert.throws(() =>
    parseLeaveCapabilities(
      { ...roster, roster: { ...roster.roster, revocationReview: 'true' } },
      'c',
      'u'
    )
  );
});
