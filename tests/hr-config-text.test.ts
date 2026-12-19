import assert from 'node:assert/strict';
import { test } from 'node:test';

import { configuredText } from '../src/lib/hr-config-text';

test('tenant text uses the requested language and falls back to the original name', () => {
  const names = { zh: '年假', bn: 'বার্ষিক ছুটি' };
  assert.equal(configuredText('Annual', names, 'zh'), '年假');
  assert.equal(configuredText('Annual', names, 'bn'), 'বার্ষিক ছুটি');
  assert.equal(configuredText('Annual', names, 'th'), 'Annual');
  assert.equal(configuredText('Annual', undefined, 'zh'), 'Annual');
  assert.equal(configuredText('Annual', names, 'unsupported'), 'Annual');
});
