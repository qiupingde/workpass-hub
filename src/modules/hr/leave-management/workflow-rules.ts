import type {
  LeaveApplicantFacts,
  LeaveType,
  LeaveWorkflowDefinition,
  LeaveWorkflowMatch,
  LeaveWorkflowRoute,
} from '@/config/hr/leave-management';

/** Pure matching only. Callers load facts from authoritative company records;
 * this function must never receive applicant attributes taken from request JSON. */
export function matchWorkflowRoute(
  definition: LeaveWorkflowDefinition,
  input: { leaveType: LeaveType; durationMinutes: number },
  facts: LeaveApplicantFacts
): { route?: LeaveWorkflowRoute; match?: LeaveWorkflowMatch } {
  if (!Number.isFinite(input.durationMinutes) || input.durationMinutes <= 0)
    return {};
  for (const [index, route] of definition.routes.entries()) {
    const conditions: LeaveWorkflowMatch['conditions'] = [
      {
        field: 'leaveType',
        values: [...route.leaveTypes],
        actual: [input.leaveType],
        matched:
          !route.leaveTypes.length ||
          route.leaveTypes.includes(input.leaveType),
      },
    ];
    if (route.minMinutes !== undefined)
      conditions.push({
        field: 'minMinutes',
        values: [String(route.minMinutes)],
        actual: [String(input.durationMinutes)],
        matched: input.durationMinutes >= route.minMinutes,
      });
    if (route.maxMinutes !== undefined)
      conditions.push({
        field: 'maxMinutes',
        values: [String(route.maxMinutes)],
        actual: [String(input.durationMinutes)],
        matched: input.durationMinutes <= route.maxMinutes,
      });
    if (conditions.some((condition) => !condition.matched)) continue;
    const applicantConditions = (route.applicant?.rules ?? []).map((rule) => {
      const source = facts[rule.field];
      const actual =
        typeof source === 'string' ? [source] : [...(source ?? [])];
      return {
        field: rule.field,
        values: [...rule.values],
        actual: [...new Set(actual)].sort(),
        matched: rule.values.some((value) => actual.includes(value)),
      };
    });
    if (
      route.applicant &&
      (!applicantConditions.length ||
        (route.applicant.mode === 'all'
          ? applicantConditions.some((condition) => !condition.matched)
          : !applicantConditions.some((condition) => condition.matched)))
    )
      continue;
    return {
      route,
      match: {
        routeIndex: index + 1,
        routeName: route.name,
        ...(route.nameTranslations
          ? { routeNameTranslations: route.nameTranslations }
          : {}),
        fallback:
          !route.leaveTypes.length &&
          route.minMinutes === undefined &&
          route.maxMinutes === undefined &&
          !route.applicant,
        mode: route.applicant?.mode ?? 'all',
        conditions: [...conditions, ...applicantConditions],
      },
    };
  }
  return {};
}

/** Employee projections explain their match without exposing other configured
 * employees or organization IDs from the route's allow-lists. */
export function workflowMatchForEmployee(
  match: LeaveWorkflowMatch
): LeaveWorkflowMatch {
  return {
    ...match,
    conditions: match.conditions.map((condition) => ({
      ...condition,
      values: [
        'personId',
        'departmentId',
        'positionId',
        'groupId',
        'customRoleId',
      ].includes(condition.field)
        ? condition.values.filter((value) => condition.actual.includes(value))
        : [...condition.values],
      actual: [...condition.actual],
    })),
  };
}
