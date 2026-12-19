import assert from 'node:assert/strict';
import { test } from 'node:test';

import { visiblePersonRow } from '../src/modules/hr/core/lists';

test('restricted personnel lists do not expose home region', () => {
  const person = { nationality: 'India', homeRegion: 'Tamil Nadu' };
  for (const role of ['foreman', 'finance']) {
    const result = visiblePersonRow({ role } as any, person);
    assert.equal(result.nationality, '');
    assert.equal(result.homeRegion, '');
  }
  assert.equal(
    visiblePersonRow({ role: 'admin' } as any, person).homeRegion,
    'Tamil Nadu'
  );
});
