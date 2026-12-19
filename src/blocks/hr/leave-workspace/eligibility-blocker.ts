/** Exact server messages only: unknown messages must remain visible. */
export function leaveEligibilityBlockerKey(
  value: string,
  code?: string
): string | undefined {
  switch (code) {
    case 'insufficient_balance':
      return 'leaveBlockerInsufficientBalance';
    case 'insufficient_year_balance':
      return 'leaveBlockerInsufficientYearBalance';
    case 'workflow_not_published':
      return 'leaveBlockerWorkflowNotPublished';
    case 'not_in_scope':
      return 'leaveEligibilityScope';
    case 'employment_required':
      return 'leaveEligibilityEmployment';
    case 'waiting_period':
      return 'leaveEligibilityWaiting';
  }
  switch (value) {
    case 'Insufficient leave balance.':
      return 'leaveBlockerInsufficientBalance';
    case 'Insufficient leave balance for a required year.':
      return 'leaveBlockerInsufficientYearBalance';
    case 'Publish an approval workflow before submitting policy-based leave.':
      return 'leaveBlockerWorkflowNotPublished';
    case 'This leave policy does not apply to you.':
      return 'leaveEligibilityScope';
    case 'Confirmed employment must cover the requested leave dates.':
      return 'leaveEligibilityEmployment';
    case 'The policy waiting period has not been completed for these dates.':
      return 'leaveEligibilityWaiting';
    default:
      return undefined;
  }
}
