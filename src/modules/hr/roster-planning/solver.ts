import type {
  PlanningFixedDuty,
  PlanningKernelAssignment,
  PlanningKernelDemand,
  PlanningKernelInput,
  PlanningKernelResult,
  PlanningRejectionCode,
} from './kernel-contract';
import {
  constraintIssues,
  fixedFor,
  projectPlanningDuty,
  staticRejection,
} from './kernel-shared';
import {
  validatePlanningInput,
  validatePlanningSolution,
} from './kernel-validation';

/** Deterministic finite-domain backtracking. Exhaustion of a configured budget
 * is never proof of infeasibility. The first complete solution is not optimal. */
export function solveRosterPlanning(
  input: PlanningKernelInput
): PlanningKernelResult {
  validatePlanningInput(input);
  const maxNodes = input.budget?.maxNodes ?? 100000,
    maxChecks = input.budget?.maxChecks ?? 2000000;
  const result: PlanningKernelResult = {
    version: 'c3c-1',
    measurementBasis: 'local_clock_minutes',
    status: 'infeasible_proven',
    assignments: [],
    bestPartial: [],
    baselineIssues: [],
    demandDiagnostics: [],
    search: {
      nodes: 0,
      checks: 0,
      maxNodes,
      maxChecks,
      rejectedChoices: {},
      exhaustive: false,
      optimalityClaimed: false,
    },
  };
  const people = [...input.people].sort((a, b) =>
    a.id.localeCompare(b.id, 'en')
  );
  const byPerson = new Map(
    people.map((person) => [
      person.id,
      input.fixedDuties.filter((duty) => duty.personId === person.id),
    ])
  );
  for (const person of people)
    result.baselineIssues.push(
      ...constraintIssues(input, person.id, byPerson.get(person.id)!)
    );
  if (result.baselineIssues.length) {
    result.search.exhaustive = true;
    return result;
  }
  let exhausted = false;
  const checkBudget = () => {
    if (result.search.checks >= maxChecks) {
      exhausted = true;
      return false;
    }
    result.search.checks++;
    return true;
  };
  const domains = new Map<string, string[]>();
  for (const demand of [...input.demands].sort((a, b) =>
    a.id.localeCompare(b.id, 'en')
  )) {
    const domain: string[] = [],
      counts = new Map<PlanningRejectionCode, number>();
    for (const person of people) {
      if (!checkBudget()) break;
      let rejected = staticRejection(input, person, demand);
      const fixed = fixedFor(input, person.id, demand.businessDate);
      if (!rejected && !fixed) {
        const duty = asDuty(demand, person.id);
        rejected =
          constraintIssues(input, person.id, [
            ...byPerson.get(person.id)!,
            duty,
          ])[0]?.code ?? null;
      }
      if (rejected) counts.set(rejected, (counts.get(rejected) ?? 0) + 1);
      else domain.push(person.id);
    }
    domains.set(demand.id, domain);
    result.demandDiagnostics.push({
      demandId: demand.id,
      required: demand.headcount,
      eligiblePeople: domain.length,
      rejections: [...counts]
        .sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([code, count]) => ({ code, people: count })),
    });
    if (exhausted) break;
  }
  if (exhausted) {
    result.status = 'search_exhausted';
    return result;
  }
  if (
    input.demands.some(
      (demand) => domains.get(demand.id)!.length < demand.headcount
    )
  ) {
    result.search.exhaustive = true;
    return result;
  }
  const slots = input.demands
    .flatMap((demand) =>
      Array.from({ length: demand.headcount }, (_, position) => ({
        demand,
        position,
      }))
    )
    .sort(
      (a, b) =>
        domains.get(a.demand.id)!.length - domains.get(b.demand.id)!.length ||
        a.demand.businessDate.localeCompare(b.demand.businessDate) ||
        a.demand.id.localeCompare(b.demand.id, 'en') ||
        a.position - b.position
    );
  const chosen: PlanningKernelAssignment[] = [],
    used = new Set<string>(),
    lastByDemand = new Map<string, string>();
  const additions = new Map(
    people.map((person) => [person.id, [] as PlanningFixedDuty[]])
  );
  const load = new Map(
    people.map((person) => [
      person.id,
      byPerson
        .get(person.id)!
        .reduce(
          (sum, duty) =>
            sum +
            projectPlanningDuty(duty.businessDate, duty.rule).totalMinutes,
          0
        ),
    ])
  );
  const reject = (code: PlanningRejectionCode) => {
    result.search.rejectedChoices[code] =
      (result.search.rejectedChoices[code] ?? 0) + 1;
  };
  function visit(index: number): boolean {
    if (index === slots.length) {
      if (!validatePlanningSolution(input, chosen))
        throw new Error(
          'Planner generated a result that failed independent validation'
        );
      result.assignments = chosen.map((row) => ({ ...row }));
      return true;
    }
    const { demand, position } = slots[index];
    const previous = lastByDemand.get(demand.id);
    const candidates = [...domains.get(demand.id)!].sort(
      (a, b) => load.get(a)! - load.get(b)! || a.localeCompare(b, 'en')
    );
    for (const personId of candidates) {
      // Symmetry reduction removes permutations of identical headcount slots,
      // not any distinct set of employees. Keep the canonical order explicit.
      if (previous !== undefined && personId.localeCompare(previous, 'en') <= 0)
        continue;
      const remainingPositions = demand.headcount - position - 1;
      if (
        remainingPositions > 0 &&
        domains
          .get(demand.id)!
          .filter(
            (candidate) =>
              candidate.localeCompare(personId, 'en') > 0 &&
              !used.has(`${candidate}/${demand.businessDate}`)
          ).length < remainingPositions
      )
        continue;
      if (result.search.nodes >= maxNodes || !checkBudget()) {
        exhausted = true;
        return false;
      }
      result.search.nodes++;
      const key = `${personId}/${demand.businessDate}`;
      if (used.has(key)) {
        reject('person_day_occupied');
        continue;
      }
      const fixed = fixedFor(input, personId, demand.businessDate),
        duty = asDuty(demand, personId);
      const current = additions.get(personId)!;
      if (!fixed) {
        const rejected = constraintIssues(input, personId, [
          ...byPerson.get(personId)!,
          ...current,
          duty,
        ])[0]?.code;
        if (rejected) {
          reject(rejected);
          continue;
        }
      }
      const assignment: PlanningKernelAssignment = {
        demandId: demand.id,
        position,
        personId,
        source: fixed ? 'existing' : 'new',
        fixedDutyId: fixed?.id ?? null,
      };
      const minutes = projectPlanningDuty(
        demand.businessDate,
        demand.rule
      ).totalMinutes;
      chosen.push(assignment);
      used.add(key);
      lastByDemand.set(demand.id, personId);
      if (!fixed) {
        current.push(duty);
        load.set(personId, load.get(personId)! + minutes);
      }
      if (chosen.length > result.bestPartial.length)
        result.bestPartial = chosen.map((row) => ({ ...row }));
      if (visit(index + 1)) return true;
      chosen.pop();
      used.delete(key);
      if (previous === undefined) lastByDemand.delete(demand.id);
      else lastByDemand.set(demand.id, previous);
      if (!fixed) {
        current.pop();
        load.set(personId, load.get(personId)! - minutes);
      }
      if (exhausted) return false;
    }
    return false;
  }
  if (visit(0)) {
    result.status = 'feasible';
    result.bestPartial = [];
  } else if (exhausted) result.status = 'search_exhausted';
  else result.search.exhaustive = true;
  return result;
}
function asDuty(
  demand: PlanningKernelDemand,
  personId: string
): PlanningFixedDuty {
  return {
    id: `candidate:${demand.id}:${personId}`,
    personId,
    businessDate: demand.businessDate,
    siteId: demand.siteId,
    shiftId: demand.shiftId,
    rule: demand.rule,
  };
}

export { validatePlanningSolution } from './kernel-validation';
export { requiredPlanningContext, projectPlanningDuty } from './kernel-shared';
