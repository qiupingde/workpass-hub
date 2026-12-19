import type { LeavePolicyDefinition } from '@/config/hr/leave-management';

/** Calendar-day deadline relative to the first day of leave, not a timer. */
export function medicalEvidenceRule(
  rule: LeavePolicyDefinition['medicalEvidence'],
  startOn: string
): { requiredBeforeFinalApproval: boolean; dueOn?: string } | undefined {
  if (!rule) return undefined;
  const dueOn =
    rule.dueDaysAfterStart === undefined
      ? undefined
      : new Date(
          Date.parse(startOn + 'T00:00:00Z') + rule.dueDaysAfterStart * 86400000
        )
          .toISOString()
          .slice(0, 10);
  return {
    requiredBeforeFinalApproval: rule.requiredBeforeFinalApproval,
    ...(dueOn ? { dueOn } : {}),
  };
}
