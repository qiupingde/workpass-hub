import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  buildIpaReview,
  ipaCandidate,
  ipaIdentityConflicts,
  ipaReviewFields,
  ipaReviewForDraftSave,
  ipaReviewIsCurrent,
  ipaReviewValue,
  makeIpaReviewProgress,
} from '../src/blocks/hr/onboarding/dual-ipa';
import { DualIpaReview } from '../src/blocks/hr/onboarding/DualIpaReview';

test('dual-source confirmation binds every value and file version and rejects invalid money', () => {
  const values: Record<string, string> = Object.fromEntries(
    ipaReviewFields.map((field) => [
      field,
      field.endsWith('Cents')
        ? '12.34'
        : field === 'weeklyHours'
          ? '44'
          : field === 'workingDays'
            ? '5.5'
            : field === 'housingProvided'
              ? 'yes'
              : 'sample',
    ])
  );
  const review: any = {
    primaryId: 'a',
    secondaryId: 'b',
    samePerson: true,
    choices: Object.fromEntries(ipaReviewFields.map((f) => [f, 'manual'])),
    confirmed: Object.fromEntries(
      ipaReviewFields.map((f) => [f, ipaReviewValue(f, values)])
    ),
  };
  assert.equal(review.confirmed.basicSalaryCents, 1234);
  const legacy: any = {
    ...review,
    identityConflictReason: 'Compared originals',
    choices: { ...review.choices },
    confirmed: { ...review.confirmed },
  };
  for (const key of [
    'weeklyHours',
    'workingDays',
    'industry',
    'sbReference',
    'housingProvided',
  ]) {
    delete legacy.choices[key];
    delete legacy.confirmed[key];
  }
  assert.equal(ipaReviewIsCurrent(legacy, 'a', 'b', values), false);
  assert.deepEqual(ipaReviewForDraftSave(legacy, 'a', 'b', values), legacy);
  const pending = makeIpaReviewProgress({
    primaryId: 'a',
    secondaryId: 'b',
    samePerson: true,
    choices: { ...legacy.choices, weeklyHours: 'secondary' },
    values,
    identityConflictConfirmed: true,
    identityConflictReason: 'Compared originals',
  });
  assert.equal(pending.finalized, false);
  assert.equal(ipaReviewIsCurrent(pending, 'a', 'b', values), false);
  assert.deepEqual(ipaReviewForDraftSave(pending, 'a', 'b', values), pending);
  assert.equal(
    ipaReviewForDraftSave(pending, 'a', 'changed', values),
    undefined
  );
  assert.equal(
    ipaReviewForDraftSave(pending, 'a', 'b', { ...values, weeklyHours: '45' }),
    undefined
  );
  assert.equal(ipaReviewIsCurrent(review, 'a', 'b', values), true);
  assert.equal(ipaReviewIsCurrent(review, 'a', 'replacement', values), false);
  assert.equal(
    ipaReviewIsCurrent({ ...review, secondaryId: 'a' }, 'a', 'a', values),
    false
  );
  assert.equal(
    ipaReviewIsCurrent(review, 'a', 'b', { ...values, fin: 'changed' }),
    false
  );
  assert.equal(
    ipaReviewIsCurrent(review, 'a', 'b', {
      ...values,
      basicSalaryCents: '1.234',
    }),
    false
  );
  assert.equal(
    ipaReviewIsCurrent({ ...review, samePerson: false }, 'a', 'b', values),
    false
  );
  assert.equal(
    ipaCandidate('basicSalaryCents', { salaryCents: 1234 }),
    '12.34'
  );
  assert.equal(
    ipaCandidate('otherDeductionCents', { deductionsCents: 456 }),
    '4.56'
  );
  assert.equal(ipaCandidate('fin', {}), null);
  assert.equal(ipaReviewValue('fin', { ...values, fin: ' s123 ' }), 'S123');
  assert.equal(
    ipaReviewValue('weeklyHours', { ...values, weeklyHours: '0' }),
    0
  );
  assert.equal(
    ipaReviewValue('weeklyHours', { ...values, weeklyHours: '168' }),
    168
  );
  assert.equal(
    ipaReviewValue('weeklyHours', { ...values, weeklyHours: '168.1' }),
    null
  );
  assert.equal(
    ipaReviewValue('workingDays', { ...values, workingDays: '.5' }),
    0.5
  );
  assert.equal(
    ipaReviewValue('workingDays', { ...values, workingDays: '5.25' }),
    null
  );
  assert.equal(
    ipaReviewValue('workingDays', { ...values, workingDays: '7' }),
    7
  );
  assert.equal(
    ipaReviewValue('workingDays', { ...values, workingDays: '7.5' }),
    null
  );
  assert.equal(ipaCandidate('weeklyHours', { weeklyHours: 44 }), '44');
  assert.equal(
    ipaIdentityConflicts(
      { passportNumber: 'A 123', fin: 'f 12' },
      { passportNumber: 'a123', fin: 'F12' }
    ),
    false
  );
  assert.equal(
    ipaIdentityConflicts(
      { passportNumber: 'A123' },
      { passportNumber: 'B123' }
    ),
    true
  );
  assert.equal(ipaIdentityConflicts({ fin: 'X12' }, {}), false);
  const input = {
    primaryId: 'a',
    secondaryId: 'b',
    samePerson: true,
    choices: review.choices,
    values,
    primary: { passportNumber: 'P111' },
    secondary: { passportNumber: 'P222' },
    identityConflictConfirmed: false,
    identityConflictReason: '',
  };
  assert.deepEqual(buildIpaReview(input), { error: 'dualConflictRequired' });
  assert.deepEqual(
    buildIpaReview({
      ...input,
      identityConflictConfirmed: true,
      identityConflictReason: ' ',
    }),
    { error: 'dualConflictRequired' }
  );
  const resolved = buildIpaReview({
    ...input,
    identityConflictConfirmed: true,
    identityConflictReason: 'Checked originals',
  });
  assert.ok('review' in resolved);
  if ('review' in resolved)
    assert.equal(resolved.review.identityConflictReason, 'Checked originals');
  assert.deepEqual(buildIpaReview({ ...input, samePerson: false }), {
    error: 'dualNeedChoices',
  });
  assert.deepEqual(
    buildIpaReview({
      ...input,
      identityConflictConfirmed: true,
      identityConflictReason: 'Checked',
      choices: { ...review.choices, basicSalaryCents: 'primary' },
    }),
    { error: 'dualChanged' }
  );
});

test('two-copy screen presents all decisions and eight language catalogs cover the copy', async () => {
  const draft: any = {
    id: 'draft',
    sourceFileId: 'a',
    secondarySourceFileId: 'b',
    sourceFile: { filename: 'a.pdf', kind: 'ipa_employer' },
    secondarySourceFile: { filename: 'b.pdf', kind: 'ipa_unknown' },
  };
  const html = renderToStaticMarkup(
    createElement(DualIpaReview, {
      draft,
      companyId: 'co',
      values: {},
      setReview: () => {},
      setDraft: () => {},
      setSourceKind: () => {},
      setSavedAt: () => {},
      save: async () => draft,
      setField: () => {},
      setDirty: () => {},
      setSaving: () => {},
      setError: () => {},
      busy: false,
    })
  );
  assert.match(html, /a\.pdf/);
  assert.match(html, /b\.pdf/);
  assert.match(html, /slot=secondary/);
  for (const field of ipaReviewFields)
    assert.match(html, new RegExp(`name="ipa-${field}"`));
  for (const locale of ['en', 'zh', 'bn', 'ms', 'hi', 'ta', 'th', 'my']) {
    const catalog = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const key of [
      'dualTitle',
      'dualHelp',
      'dualSamePerson',
      'dualSalaryScope',
      'dualChoice.primary',
      'dualChoice.secondary',
      'dualChoice.manual',
      'dualUnconfirmed',
      'dualInvalidTerm',
      'cpfSourceHelp',
    ])
      assert.ok(catalog['hr.onboarding.' + key], `${locale}: ${key}`);
    for (const key of [
      'weeklyHours',
      'workingDays',
      'industry',
      'sbReference',
      'housingProvided',
      'cpfNumber',
    ])
      assert.ok(catalog['hr.field.' + key], `${locale}: ${key}`);
  }
});
