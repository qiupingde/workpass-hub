import type { PayrollAdjustmentIntent } from '@/config/hr/payroll-adjustments';

import { validDate, validPeriod } from '../payroll-settlement/validation';

export function adjustmentIntentErrors(
  intent: PayrollAdjustmentIntent,
  maximumChanges: number
) {
  const errors: string[] = [];
  if (
    !intent.originalPayrollId ||
    !validPeriod(intent.postingMonth) ||
    !validDate(intent.scheduledPayOn) ||
    !intent.managementReason.trim() ||
    intent.managementReason.length > 1000 ||
    intent.employeeNote.length > 1000
  )
    errors.push('required');
  if (!intent.rateChanges.length || intent.rateChanges.length > maximumChanges)
    errors.push('invalidChanges');
  for (const [index, change] of intent.rateChanges.entries()) {
    if (
      !change.originalLineId ||
      !validDate(change.effectiveFrom) ||
      !validDate(change.effectiveUntil) ||
      change.effectiveUntil < change.effectiveFrom ||
      !change.employeeExplanation.trim() ||
      change.employeeExplanation.length > 1000
    )
      errors.push('invalidChange');
    if (
      !Number.isSafeInteger(change.rate.minorUnits) ||
      change.rate.minorUnits < 0 ||
      change.rate.minorUnits > 100000000 ||
      !Number.isSafeInteger(change.rate.per.numerator) ||
      change.rate.per.numerator < 1 ||
      change.rate.per.numerator > 1000000000 ||
      !Number.isSafeInteger(change.rate.per.denominator) ||
      change.rate.per.denominator < 1 ||
      change.rate.per.denominator > 1000000000 ||
      !['half_up', 'down', 'up'].includes(change.rate.rounding)
    )
      errors.push('invalidRate');
    if (
      intent.rateChanges.some(
        (other, otherIndex) =>
          otherIndex < index &&
          other.originalLineId === change.originalLineId &&
          other.effectiveFrom <= change.effectiveUntil &&
          change.effectiveFrom <= other.effectiveUntil
      )
    )
      errors.push('overlappingChanges');
  }
  return [...new Set(errors)];
}
