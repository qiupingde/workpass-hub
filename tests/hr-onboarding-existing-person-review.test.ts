import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  onboardingCompletionKey,
  reviewedExistingPerson,
} from '../src/blocks/hr/onboarding/existing-person-review';

test('identity confirmation is invalidated immediately by a different person or profile version', () => {
  const confirmed = { id: 'person-a', version: 3 };
  assert.equal(
    reviewedExistingPerson({ id: 'person-a', version: 3 }, confirmed),
    true
  );
  assert.equal(
    reviewedExistingPerson({ id: 'person-a', version: 4 }, confirmed),
    false
  );
  assert.equal(
    reviewedExistingPerson({ id: 'person-b', version: 3 }, confirmed),
    false
  );
  assert.equal(reviewedExistingPerson(undefined, confirmed), false);
  assert.equal(
    reviewedExistingPerson({ id: 'person-a', version: 3 }, null),
    false
  );
});

test('completion message claims an existing link only for the selected person', () => {
  assert.equal(
    onboardingCompletionKey('person-a', 'person-a'),
    'completedExisting'
  );
  assert.equal(onboardingCompletionKey('person-a', 'person-b'), 'completed');
  assert.equal(onboardingCompletionKey(undefined, 'person-a'), 'completed');
});
