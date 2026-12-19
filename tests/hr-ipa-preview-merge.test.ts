import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeIpaProposal } from '../src/blocks/hr/onboarding/preview-merge';

test('IPA proposal fills blanks but does not replace existing reviewed or manual values', () => {
  assert.deepEqual(mergeIpaProposal('', 'Synthetic A'), {
    value: 'Synthetic A',
    conflict: false,
  });
  assert.deepEqual(mergeIpaProposal('Synthetic A', 'Synthetic B'), {
    value: 'Synthetic A',
    conflict: true,
  });
  assert.deepEqual(mergeIpaProposal('Synthetic A', ' Synthetic A '), {
    value: 'Synthetic A',
    conflict: false,
  });
});
