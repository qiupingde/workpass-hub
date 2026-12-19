import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toMinorUnits } from '../src/blocks/hr/claims/money';

test('currency entry converts exact decimal amounts using currency precision', () => {
  assert.equal(toMinorUnits('12.50', 'SGD'), 1250);
  assert.equal(toMinorUnits('12,5', 'SGD'), 1250);
  assert.equal(toMinorUnits('12', 'JPY'), 12);
  assert.equal(toMinorUnits('12.345', 'KWD'), 12345);
  for (const [value, currency] of [
    ['1.001', 'SGD'],
    ['12.5', 'JPY'],
    ['0', 'SGD'],
    ['1,000.00', 'SGD'],
    ['1e3', 'SGD'],
    ['10000000.01', 'SGD'],
    ['-1', 'SGD'],
  ])
    assert.equal(toMinorUnits(value, currency), null);
});
