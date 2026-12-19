import type { IpaReview } from './shared';

export const ipaReviewFields = [
  'fullName',
  'passportNumber',
  'fin',
  'basicSalaryCents',
  'fixedAllowanceCents',
  'monthlySalaryCents',
  'housingDeductionCents',
  'otherDeductionCents',
  'otRateCents',
  'dailyRateCents',
  'levyCents',
  'weeklyHours',
  'workingDays',
  'industry',
  'sbReference',
  'housingProvided',
  'cpfNumber',
] as const;
export type IpaReviewField = (typeof ipaReviewFields)[number];
export type IpaSource = 'primary' | 'secondary' | 'manual';
export function ipaIdentityConflicts(
  primary: Record<string, unknown>,
  secondary: Record<string, unknown>
): boolean {
  return ['passportNumber', 'fin'].some((field) => {
    const a = String(primary[field] ?? '')
      .replace(/\s/g, '')
      .toUpperCase();
    const b = String(secondary[field] ?? '')
      .replace(/\s/g, '')
      .toUpperCase();
    return !!a && !!b && a !== b;
  });
}
export function ipaReviewValue(
  field: IpaReviewField,
  values: Record<string, string>
): string | number | null {
  const value = (values[field] ?? '').trim();
  if (!value) return null;
  if (field === 'weeklyHours' || field === 'workingDays') {
    const number = Number(value);
    if (
      !Number.isFinite(number) ||
      number < 0 ||
      (field === 'weeklyHours'
        ? number > 168
        : number > 7 || !Number.isInteger(number * 2))
    )
      return null;
    return number;
  }
  if (!field.endsWith('Cents'))
    return field === 'passportNumber' || field === 'fin'
      ? value.toUpperCase()
      : value;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const amount = Math.round(Number(value) * 100);
  return Number.isSafeInteger(amount) ? amount : null;
}
export function ipaReviewIsCurrent(
  review: IpaReview | undefined,
  primaryId: string | null | undefined,
  secondaryId: string | null | undefined,
  values: Record<string, string>
): boolean {
  return (
    !!review &&
    review.finalized !== false &&
    review.samePerson &&
    !!primaryId &&
    !!secondaryId &&
    primaryId !== secondaryId &&
    review.primaryId === primaryId &&
    review.secondaryId === secondaryId &&
    ipaReviewFields.every(
      (field) =>
        !!review.choices[field] &&
        !(
          (field.endsWith('Cents') ||
            field === 'weeklyHours' ||
            field === 'workingDays') &&
          values[field]?.trim() &&
          ipaReviewValue(field, values) === null
        ) &&
        review.confirmed[field] === ipaReviewValue(field, values)
    )
  );
}
/** An incomplete decision can be saved, but never passes the complete-review check. */
export function ipaReviewIsPersistable(
  review: IpaReview | undefined,
  primaryId: string | null | undefined,
  secondaryId: string | null | undefined,
  values: Record<string, string>
): boolean {
  if (
    !review ||
    !primaryId ||
    !secondaryId ||
    primaryId === secondaryId ||
    review.primaryId !== primaryId ||
    review.secondaryId !== secondaryId
  )
    return false;
  return ipaReviewFields.every((field) => {
    if (!Object.hasOwn(review.confirmed, field)) return true;
    if (
      (field.endsWith('Cents') ||
        field === 'weeklyHours' ||
        field === 'workingDays') &&
      values[field]?.trim() &&
      ipaReviewValue(field, values) === null
    )
      return false;
    return review.confirmed[field] === ipaReviewValue(field, values);
  });
}
export function ipaReviewForDraftSave(
  review: IpaReview | undefined,
  primaryId: string | null | undefined,
  secondaryId: string | null | undefined,
  values: Record<string, string>
) {
  return ipaReviewIsPersistable(review, primaryId, secondaryId, values)
    ? review
    : undefined;
}
export function makeIpaReviewProgress(input: {
  primaryId: string;
  secondaryId: string;
  samePerson: boolean;
  choices: Partial<Record<string, IpaSource>>;
  values: Record<string, string>;
  identityConflictConfirmed: boolean;
  identityConflictReason: string;
}): IpaReview {
  return {
    primaryId: input.primaryId,
    secondaryId: input.secondaryId,
    samePerson: input.samePerson,
    finalized: false,
    identityConflictConfirmed: input.identityConflictConfirmed,
    identityConflictReason: input.identityConflictReason,
    choices: input.choices as IpaReview['choices'],
    confirmed: Object.fromEntries(
      ipaReviewFields
        .filter((field) => input.choices[field])
        .map((field) => [field, ipaReviewValue(field, input.values)])
    ),
  };
}
export function ipaCandidate(
  field: IpaReviewField,
  values: Record<string, unknown>
): string | null {
  const key =
    field === 'basicSalaryCents'
      ? 'salaryCents'
      : field === 'otherDeductionCents'
        ? 'deductionsCents'
        : field;
  const value = values[key];
  if (value == null || value === '') return null;
  if (field.endsWith('Cents'))
    return typeof value === 'number' && Number.isFinite(value)
      ? (value / 100).toFixed(2)
      : null;
  return String(value);
}

export function buildIpaReview(input: {
  primaryId?: string | null;
  secondaryId?: string | null;
  samePerson: boolean;
  choices: Partial<Record<string, IpaSource>>;
  values: Record<string, string>;
  primary: Record<string, unknown>;
  secondary: Record<string, unknown>;
  identityConflictConfirmed: boolean;
  identityConflictReason: string;
}): { review: IpaReview } | { error: string } {
  const { primaryId, secondaryId, samePerson, choices, values } = input;
  if (
    !primaryId ||
    !secondaryId ||
    primaryId === secondaryId ||
    !samePerson ||
    !ipaReviewFields.every((field) => choices[field])
  )
    return { error: 'dualNeedChoices' };
  if (
    ipaIdentityConflicts(input.primary, input.secondary) &&
    (!input.identityConflictConfirmed || !input.identityConflictReason.trim())
  )
    return { error: 'dualConflictRequired' };
  for (const field of ipaReviewFields) {
    const source = choices[field]!;
    if (
      source !== 'manual' &&
      ipaCandidate(field, input[source]) !== (values[field] ?? '').trim()
    )
      return { error: 'dualChanged' };
    if (
      (field.endsWith('Cents') ||
        field === 'weeklyHours' ||
        field === 'workingDays') &&
      values[field]?.trim() &&
      ipaReviewValue(field, values) === null
    )
      return {
        error: field.endsWith('Cents')
          ? 'dualInvalidAmount'
          : 'dualInvalidTerm',
      };
  }
  return {
    review: {
      primaryId,
      secondaryId,
      samePerson: true,
      finalized: true,
      identityConflictConfirmed: input.identityConflictConfirmed,
      identityConflictReason: input.identityConflictReason.trim(),
      choices: choices as Record<string, IpaSource>,
      confirmed: Object.fromEntries(
        ipaReviewFields.map((field) => [field, ipaReviewValue(field, values)])
      ),
    },
  };
}
