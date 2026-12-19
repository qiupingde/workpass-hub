/**
 * Declared IPA salary terms (MOM "salary details"). One validator for every
 * entry path: the onboarding wizard, the workspace IPA import and later edits
 * of a salary_terms record. Money is integer cents.
 */
import { z } from 'zod';

import { HrError } from './core/context';

const cents = z.number().int().nonnegative().max(1e9);

export const SALARY_TERM_MONEY_KEYS = [
  'basicSalaryCents',
  'fixedAllowanceCents',
  'monthlySalaryCents',
  'housingDeductionCents',
  'otherDeductionCents',
  'otRateCents',
  'dailyRateCents',
  'levyCents',
] as const;
export const SALARY_TERM_KEYS = [
  ...SALARY_TERM_MONEY_KEYS,
  'weeklyHours',
  'workingDays',
  'industry',
  'sbReference',
  'housingProvided',
] as const;
export type SalaryTermKey = (typeof SALARY_TERM_KEYS)[number];

/** IPA working weeks are whole or half days (5.5 is common for WP holders). */
export const workingDays = z
  .number()
  .min(0)
  .max(7)
  .refine((v) => Number.isInteger(v * 2), 'Working days must be in half days');

export const salaryTermFields = {
  basicSalaryCents: cents,
  fixedAllowanceCents: cents,
  monthlySalaryCents: cents,
  housingDeductionCents: cents,
  otherDeductionCents: cents,
  /** Combined deduction kept only for records saved before the split. */
  fixedDeductionCents: cents,
  otRateCents: cents,
  dailyRateCents: cents,
  levyCents: cents,
  weeklyHours: z.number().nonnegative().max(168),
  workingDays,
  industry: z.string().trim().max(200),
  sbReference: z.string().trim().max(100),
  housingProvided: z.enum(['yes', 'no']),
};

/** Stored salary_terms details: known keys are typed, provenance keys pass through. */
export const salaryTermsDetailsSchema = z
  .object(
    Object.fromEntries(
      Object.entries(salaryTermFields).map(([k, v]) => [
        k,
        v.nullable().optional(),
      ])
    ) as unknown as {
      [K in keyof typeof salaryTermFields]: z.ZodOptional<
        z.ZodNullable<(typeof salaryTermFields)[K]>
      >;
    }
  )
  .passthrough();

type Terms = Partial<Record<keyof typeof salaryTermFields, unknown>>;
const num = (v: unknown) => (typeof v === 'number' ? v : undefined);

/**
 * MOM states monthly salary as basic + fixed allowances − all monthly
 * deductions. Returns the expected cents when the stored totals contradict it.
 */
export function salaryTermsInconsistency(terms: Terms): number | null {
  const basic = num(terms.basicSalaryCents);
  const monthly = num(terms.monthlySalaryCents);
  if (basic === undefined || monthly === undefined) return null;
  const housing = num(terms.housingDeductionCents);
  const other = num(terms.otherDeductionCents);
  const deductions =
    housing === undefined && other === undefined
      ? (num(terms.fixedDeductionCents) ?? 0)
      : (housing ?? 0) + (other ?? 0);
  const expected = basic + (num(terms.fixedAllowanceCents) ?? 0) - deductions;
  return expected === monthly ? null : expected;
}

export function salaryTermsMessage(expected: number) {
  return `Monthly salary must equal basic salary + fixed allowances − monthly deductions (S$${(expected / 100).toFixed(2)}).`;
}

/** Validates salary_terms details for record.save and the IPA import. */
export function parseSalaryTermsDetails(raw: unknown) {
  const parsed = salaryTermsDetailsSchema.parse(raw);
  const expected = salaryTermsInconsistency(parsed);
  if (expected !== null) throw new HrError(salaryTermsMessage(expected));
  return parsed;
}
