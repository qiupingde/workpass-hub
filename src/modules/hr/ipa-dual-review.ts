/** Comparison uses proposals extracted from the retained files, not client-supplied source values. */
export const dualIpaFields = [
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
export type DualIpaField = (typeof dualIpaFields)[number];
export type IpaProposal = Partial<Record<DualIpaField, string | number>>;
export type IpaDecision = 'primary' | 'secondary' | 'manual';

/** Both sources and every field need an explicit human decision, even where extraction returns no value. */
export function checkDualIpaReview(input: {
  primaryId: string;
  secondaryId: string;
  review: {
    primaryId: string;
    secondaryId: string;
    samePerson: boolean;
    finalized?: boolean;
    identityConflictConfirmed?: boolean;
    identityConflictReason?: string;
    choices: Partial<Record<DualIpaField, IpaDecision>>;
    confirmed: Partial<Record<DualIpaField, string | number | null>>;
  };
  primary: IpaProposal;
  secondary: IpaProposal;
  final: IpaProposal;
}): string[] {
  const failures: string[] = [];
  if (
    !input.review.samePerson ||
    input.review.finalized === false ||
    input.primaryId === input.secondaryId ||
    input.review.primaryId !== input.primaryId ||
    input.review.secondaryId !== input.secondaryId
  )
    failures.push('source_confirmation');
  for (const field of ['passportNumber', 'fin'] as const) {
    const a = String(input.primary[field] ?? '')
      .replace(/\s/g, '')
      .toUpperCase();
    const b = String(input.secondary[field] ?? '')
      .replace(/\s/g, '')
      .toUpperCase();
    if (
      a &&
      b &&
      a !== b &&
      (!input.review.identityConflictConfirmed ||
        !input.review.identityConflictReason?.trim())
    )
      failures.push('identity_conflict_' + field);
  }
  for (const field of dualIpaFields) {
    const normalize = (value: unknown) => {
      const text = String(value ?? '').trim();
      return field === 'passportNumber' || field === 'fin'
        ? text.toUpperCase()
        : text;
    };
    const choice = input.review.choices[field];
    if (
      !choice ||
      !['primary', 'secondary', 'manual'].includes(choice) ||
      !Object.hasOwn(input.review.confirmed, field)
    ) {
      failures.push(field);
      continue;
    }
    if (
      normalize(input.review.confirmed[field]) !== normalize(input.final[field])
    ) {
      failures.push(field);
      continue;
    }
    if (choice === 'manual') continue;
    const proposed = input[choice][field];
    const actual = input.final[field];
    if (
      proposed === undefined ||
      proposed === null ||
      String(proposed).trim() === '' ||
      normalize(proposed) !== normalize(actual)
    )
      failures.push(field);
  }
  return failures;
}
