import type {
  LeaveType,
  LeaveWorkflowRoute,
} from '@/config/hr/leave-management';

const allTypes: readonly LeaveType[] = ['annual', 'sick', 'unpaid', 'other'];
const types = (route: LeaveWorkflowRoute): readonly LeaveType[] =>
  route.leaveTypes.length ? route.leaveTypes : allTypes;

/** A conservative proof that every applicant matching current also matches earlier. */
function coversApplicant(
  earlier: LeaveWorkflowRoute['applicant'],
  current: LeaveWorkflowRoute['applicant']
) {
  if (!earlier) return true;
  if (!current || !earlier.rules.length || !current.rules.length) return false;
  if (
    earlier.rules.some((r) => !r.values.length) ||
    current.rules.some((r) => !r.values.length)
  )
    return false;
  // If every value in a current rule is accepted by an earlier rule on the
  // same attribute, satisfying the current rule implies the earlier one.
  const implies = (
    c: (typeof current.rules)[number],
    e: (typeof earlier.rules)[number]
  ) =>
    c.field === e.field && c.values.every((value) => e.values.includes(value));
  if (earlier.mode === 'all') {
    return earlier.rules.every((e) =>
      current.mode === 'all'
        ? current.rules.some((c) => implies(c, e))
        : current.rules.every((c) => implies(c, e))
    );
  }
  return current.mode === 'all'
    ? current.rules.some((c) => earlier.rules.some((e) => implies(c, e)))
    : current.rules.every((c) => earlier.rules.some((e) => implies(c, e)));
}

/** Only identify coverage proven by type, duration and applicant conditions. */
export function shadowedLeaveRoutes(routes: LeaveWorkflowRoute[]) {
  return routes.map((current, index) => {
    const currentMin = current.minMinutes ?? 0;
    const currentMax = current.maxMinutes ?? Infinity;
    if (
      !Number.isFinite(currentMin) ||
      Number.isNaN(currentMax) ||
      currentMin > currentMax
    )
      return null;
    const earlier = routes.findIndex((route, earlierIndex) => {
      if (
        earlierIndex >= index ||
        !coversApplicant(route.applicant, current.applicant)
      )
        return false;
      const min = route.minMinutes ?? 0,
        max = route.maxMinutes ?? Infinity;
      return (
        Number.isFinite(min) &&
        !Number.isNaN(max) &&
        min <= max &&
        min <= currentMin &&
        max >= currentMax &&
        types(current).every((type) => types(route).includes(type))
      );
    });
    return earlier < 0 ? null : earlier;
  });
}

/** Prove coverage by a union of earlier routes. Every contributing applicant
 * condition must independently cover the later one; partial applicant unions
 * are intentionally not guessed. Duration intervals must overlap, so this is
 * also sound for fractional durations accepted by the pure route matcher. */
export function jointlyShadowedLeaveRoutes(routes: LeaveWorkflowRoute[]) {
  return routes.map((current, index): number[] | null => {
    const start = current.minMinutes ?? 0;
    const end = current.maxMinutes ?? Infinity;
    if (!Number.isFinite(start) || Number.isNaN(end) || start > end)
      return null;
    const used = new Set<number>();
    for (const type of types(current)) {
      const intervals = routes
        .slice(0, index)
        .flatMap((route, routeIndex) => {
          const min = route.minMinutes ?? 0;
          const max = route.maxMinutes ?? Infinity;
          return types(route).includes(type) &&
            coversApplicant(route.applicant, current.applicant) &&
            Number.isFinite(min) &&
            !Number.isNaN(max) &&
            min <= max &&
            max >= start &&
            min <= end
            ? [{ min, max, routeIndex }]
            : [];
        })
        .sort(
          (a, b) =>
            a.min - b.min || b.max - a.max || a.routeIndex - b.routeIndex
        );
      let edge = start;
      let reached = false;
      for (const interval of intervals) {
        if (interval.min > edge) break;
        if (interval.max < edge) continue;
        if (interval.max > edge || !reached) used.add(interval.routeIndex);
        edge = Math.max(edge, interval.max);
        reached = true;
        if (edge >= end) break;
      }
      if (!reached || edge < end) return null;
    }
    return used.size > 1 ? [...used].sort((a, b) => a - b) : null;
  });
}

/** A branch matching every supported type without other conditions is a fallback. */
export function isUnconditionalLeaveRoute(route: LeaveWorkflowRoute) {
  return (
    !route.applicant &&
    route.minMinutes === undefined &&
    route.maxMinutes === undefined &&
    allTypes.every((type) => types(route).includes(type))
  );
}
