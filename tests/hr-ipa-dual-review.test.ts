import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkDualIpaReview } from '../src/modules/hr/ipa-dual-review';

test('dual IPA decisions must match retained sources, with explicit identity review', () => {
  const input = {
    primaryId: 'a',
    secondaryId: 'b',
    review: {
      primaryId: 'a',
      secondaryId: 'b',
      samePerson: true,
      confirmed: {
        fullName: 'Synthetic A',
        passportNumber: 'SYNTHETIC',
        fin: 'MANUAL',
        basicSalaryCents: 10000,
        fixedAllowanceCents: null,
        monthlySalaryCents: null,
        housingDeductionCents: null,
        otherDeductionCents: null,
        otRateCents: null,
        dailyRateCents: null,
        levyCents: null,
        weeklyHours: 44,
        workingDays: 5.5,
        industry: 'CONSTRUCTION',
        sbReference: 'SB123',
        housingProvided: 'yes',
        cpfNumber: 'CPF123',
      },
      choices: {
        fullName: 'primary',
        passportNumber: 'secondary',
        fin: 'manual',
        basicSalaryCents: 'primary',
        fixedAllowanceCents: 'manual',
        monthlySalaryCents: 'manual',
        housingDeductionCents: 'manual',
        otherDeductionCents: 'manual',
        otRateCents: 'manual',
        dailyRateCents: 'manual',
        levyCents: 'manual',
        weeklyHours: 'primary',
        workingDays: 'primary',
        industry: 'secondary',
        sbReference: 'secondary',
        housingProvided: 'primary',
        cpfNumber: 'secondary',
      },
    },
    primary: {
      fullName: 'Synthetic A',
      basicSalaryCents: 10000,
      weeklyHours: 44,
      workingDays: 5.5,
      housingProvided: 'yes',
    },
    secondary: {
      passportNumber: 'SYNTHETIC',
      industry: 'CONSTRUCTION',
      sbReference: 'SB123',
      cpfNumber: 'CPF123',
    },
    final: {
      fullName: 'Synthetic A',
      passportNumber: 'SYNTHETIC',
      fin: 'MANUAL',
      basicSalaryCents: 10000,
      weeklyHours: 44,
      workingDays: 5.5,
      industry: 'CONSTRUCTION',
      sbReference: 'SB123',
      housingProvided: 'yes',
      cpfNumber: 'CPF123',
    },
  } as const;
  assert.deepEqual(checkDualIpaReview(input), []);
  assert.ok(
    checkDualIpaReview({
      ...input,
      final: { ...input.final, weeklyHours: 45 },
    }).includes('weeklyHours')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      primary: { ...input.primary, housingProvided: 'no' },
    }).includes('housingProvided')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      secondary: { ...input.secondary, sbReference: 'OTHER' },
    }).includes('sbReference')
  );
  const old = {
    ...input.review,
    choices: { ...input.review.choices },
    confirmed: { ...input.review.confirmed },
  };
  delete (old.choices as any).weeklyHours;
  delete (old.confirmed as any).weeklyHours;
  assert.ok(
    checkDualIpaReview({ ...input, review: old }).includes('weeklyHours')
  );
  const alternate = {
    ...input,
    secondary: { ...input.secondary, weeklyHours: 44 },
    review: {
      ...input.review,
      choices: {
        ...input.review.choices,
        weeklyHours: 'secondary' as const,
        industry: 'manual' as const,
        housingProvided: 'manual' as const,
      },
      confirmed: {
        ...input.review.confirmed,
        industry: 'Manual sector',
        housingProvided: 'no',
      },
    },
    final: { ...input.final, industry: 'Manual sector', housingProvided: 'no' },
  };
  assert.deepEqual(checkDualIpaReview(alternate), []);
  assert.ok(
    checkDualIpaReview({
      ...input,
      final: { ...input.final, cpfNumber: 'ALTERED' },
    }).includes('cpfNumber')
  );
  assert.deepEqual(
    checkDualIpaReview({
      ...input,
      review: {
        ...input.review,
        choices: { ...input.review.choices, cpfNumber: 'manual' },
        confirmed: { ...input.review.confirmed, cpfNumber: 'CORRECTED' },
      },
      final: { ...input.final, cpfNumber: 'CORRECTED' },
    }),
    []
  );
  assert.ok(
    checkDualIpaReview({
      ...alternate,
      secondary: { ...alternate.secondary, weeklyHours: 40 },
    }).includes('weeklyHours')
  );
  assert.deepEqual(
    checkDualIpaReview({
      ...alternate,
      review: {
        ...alternate.review,
        confirmed: { ...alternate.review.confirmed, housingProvided: null },
      },
      final: { ...alternate.final, housingProvided: undefined },
    }),
    []
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      review: { ...input.review, samePerson: false },
    }).includes('source_confirmation')
  );
  assert.ok(
    checkDualIpaReview({ ...input, secondaryId: 'replacement' }).includes(
      'source_confirmation'
    )
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      final: { ...input.final, basicSalaryCents: 20000 },
    }).includes('basicSalaryCents')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      final: { ...input.final, fin: 'changed' },
    }).includes('fin')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      primary: { ...input.primary, fullName: undefined },
    }).includes('fullName')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      primary: { ...input.primary, passportNumber: 'A111' },
      secondary: { ...input.secondary, passportNumber: 'B222' },
    }).includes('identity_conflict_passportNumber')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      primary: { ...input.primary, fin: 'F111' },
      secondary: { ...input.secondary, fin: 'F222' },
    }).includes('identity_conflict_fin')
  );
  assert.ok(
    checkDualIpaReview({
      ...input,
      primary: { ...input.primary, passportNumber: 'A111' },
      review: {
        ...input.review,
        identityConflictConfirmed: true,
        identityConflictReason: '  ',
      },
    }).includes('identity_conflict_passportNumber')
  );
  assert.deepEqual(
    checkDualIpaReview({
      ...input,
      primary: { ...input.primary, passportNumber: 'A111' },
      review: {
        ...input.review,
        identityConflictConfirmed: true,
        identityConflictReason: 'Reviewed both original documents',
      },
    }),
    []
  );
  assert.deepEqual(
    checkDualIpaReview({
      ...input,
      secondary: { ...input.secondary, passportNumber: 'synthetic' },
      final: { ...input.final, passportNumber: 'synthetic' },
    }),
    []
  );
});
