import assert from 'node:assert/strict';
import { test } from 'node:test';

import { notificationFormatCompatible } from '../src/blocks/hr/notification-center/format';

test('notification roster formats require negotiation and reject malformed or unknown modes', () => {
  const normal = { items: [{ kind: 'leave', data: { status: 'approved' } }] };
  const roster = {
    items: [{ kind: 'leave', data: { calculationMode: 'roster' } }],
  };
  assert.equal(notificationFormatCompatible(normal, false), true);
  assert.equal(notificationFormatCompatible(roster, false), false);
  assert.equal(notificationFormatCompatible(roster, true), true);
  assert.equal(
    notificationFormatCompatible(
      { items: [{ kind: 'leave', data: { calculationMode: 'future' } }] },
      true
    ),
    false
  );
  assert.equal(
    notificationFormatCompatible(
      { items: [{ kind: 'time', data: { calculationMode: 'roster' } }] },
      true
    ),
    false
  );
  assert.equal(notificationFormatCompatible({ items: [null] }, true), false);
  assert.equal(
    notificationFormatCompatible({ items: [{ data: [] }] }, true),
    false
  );
});
