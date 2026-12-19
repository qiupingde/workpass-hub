import assert from 'node:assert/strict';
import { test } from 'node:test';

import { kmToMeters } from '../src/blocks/hr/claims/mileage';

test('kilometres convert exactly to bounded integer metres', () => {
  for (const [input, expected] of [
    ['12.5', 12500],
    ['0.001', 1],
    ['10000', 10000000],
    ['12,345', 12345],
    ['001.020', 1020],
  ] as const)
    assert.equal(kmToMeters(input), expected, input);
  for (const input of [
    '0',
    '0.0001',
    '10000.001',
    '-1',
    '1e3',
    '12,345.6',
    '',
    'abc',
  ])
    assert.equal(kmToMeters(input), null, input);
});
