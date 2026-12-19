import type { PlanningIssue } from '@/config/hr/roster-planning';

import type {
  PlanningKernelResult,
  PlanningRejectionCode,
} from './kernel-contract';

/** Manager-only explanations. These describe rejected candidate choices, not a
 * count of distinct employees or a minimal proof of why the problem is unsat. */
export const planningRejectionMessages: Record<PlanningRejectionCode, string> =
  {
    inactive_person:
      'A candidate is inactive and cannot receive a new assignment.',
    site_unavailable:
      'A candidate lacks the required worksite assignment for the full duty span.',
    skill_unavailable:
      'A candidate lacks a required active skill qualification for the full duty span.',
    unavailable_day:
      'A candidate date is reserved by an existing rest, unassigned source or day lock.',
    unknown_context:
      'A candidate has incomplete or conflicting schedule context needed by a constraint.',
    approved_leave:
      'A candidate duty overlaps approved leave during its planned working intervals.',
    fixed_duty_mismatch:
      'An existing fixed duty does not match the required worksite and exact shift.',
    person_day_occupied:
      'A candidate already occupies a slot or a fixed duty on this business date.',
    overlapping_duty:
      'A candidate duty overlaps another duty, including its breaks and overnight span.',
    minimum_rest:
      'A candidate choice does not meet the configured minimum rest between duty spans.',
    consecutive_days:
      'A candidate choice exceeds the configured consecutive working calendar days.',
    day_limit:
      'A candidate choice exceeds the configured daily planned net-minute limit.',
    week_limit:
      'A candidate choice exceeds the configured weekly planned net-minute limit.',
    month_limit:
      'A candidate choice exceeds the configured monthly planned net-minute limit.',
  };

export function planningKernelIssues(
  result: PlanningKernelResult
): PlanningIssue[] {
  if (result.status === 'feasible') return [];
  const issues: PlanningIssue[] = result.baselineIssues.map((i) => ({
    code: i.code,
    severity: 'error',
    message: planningRejectionMessages[i.code],
    personId: i.personId,
    businessDate: i.startOn,
    demandId: null,
  }));
  for (const diagnostic of result.demandDiagnostics) {
    if (diagnostic.eligiblePeople < diagnostic.required)
      issues.push({
        code: 'demand_capacity',
        severity: 'error',
        message: 'There are insufficient eligible employees for this demand.',
        personId: null,
        businessDate: null,
        demandId: diagnostic.demandId,
      });
    for (const rejection of diagnostic.rejections) {
      if (rejection.people <= 0) continue;
      issues.push({
        code: rejection.code,
        severity: 'error',
        message: planningRejectionMessages[rejection.code],
        personId: null,
        businessDate: null,
        demandId: diagnostic.demandId,
      });
    }
  }
  for (const code of Object.keys(
    planningRejectionMessages
  ) as PlanningRejectionCode[]) {
    if ((result.search.rejectedChoices[code] ?? 0) <= 0) continue;
    if (issues.some((i) => i.code === code && i.demandId === null)) continue;
    issues.push({
      code,
      severity: 'error',
      message: planningRejectionMessages[code],
      personId: null,
      businessDate: null,
      demandId: null,
    });
  }
  issues.push({
    code:
      result.status === 'search_exhausted' ? 'search_exhausted' : 'infeasible',
    severity: 'error',
    message:
      result.status === 'search_exhausted'
        ? 'The planning search budget was reached. This is not proof of infeasibility.'
        : 'No complete assignment satisfies the fixed planning problem.',
    personId: null,
    businessDate: null,
    demandId: null,
  });
  return issues;
}
