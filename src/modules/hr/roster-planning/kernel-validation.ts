import type {
  PlanningFixedDuty,
  PlanningKernelAssignment,
  PlanningKernelInput,
} from './kernel-contract';
import {
  constraintIssues,
  dateRange,
  dayNumber,
  fixedFor,
  projectPlanningDuty,
  requiredPlanningContext,
  staticRejection,
} from './kernel-shared';

const integer = (value: number, min: number, max: number) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const identifier = (value: string) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;
function unique(values: string[], label: string) {
  if (
    values.some((value) => !identifier(value)) ||
    new Set(values).size !== values.length
  )
    throw new RangeError(`Invalid or repeated ${label}`);
}
export function validatePlanningInput(
  input: PlanningKernelInput,
  requireDemands = true
) {
  if (!input || !input.constraints)
    throw new RangeError('Planning input is required');
  const c = input.constraints;
  if (
    !integer(c.weekStartsOn, 0, 6) ||
    !integer(c.minRestMinutes, 0, 10080) ||
    (c.maxConsecutiveDays !== null && !integer(c.maxConsecutiveDays, 1, 31)) ||
    (c.maxNetMinutesPerDay !== null &&
      !integer(c.maxNetMinutesPerDay, 0, 1440)) ||
    (c.maxNetMinutesPerWeek !== null &&
      !integer(c.maxNetMinutesPerWeek, 0, 10080)) ||
    (c.maxNetMinutesPerMonth !== null &&
      !integer(c.maxNetMinutesPerMonth, 0, 44640))
  )
    throw new RangeError('Invalid explicit planning constraints');
  if (
    dateRange(input.startOn, input.endOn).length > 31 ||
    input.startOn < '2000-01-01' ||
    input.endOn > '2199-12-31'
  )
    throw new RangeError('Planning is limited to 31 days');
  const needed = requiredPlanningContext(input.startOn, input.endOn, c);
  if (
    input.contextStartOn > needed.startOn ||
    input.contextEndOn < needed.endOn
  )
    throw new RangeError('Incomplete planning context');
  dateRange(input.contextStartOn, input.contextEndOn);
  if (
    !Array.isArray(input.people) ||
    input.people.length < 1 ||
    input.people.length > 100 ||
    !Array.isArray(input.demands) ||
    (requireDemands && input.demands.length < 1) ||
    input.demands.length > 200 ||
    !Array.isArray(input.fixedDuties) ||
    input.fixedDuties.length > 15000 ||
    !Array.isArray(input.absences) ||
    input.absences.length > 20000
  )
    throw new RangeError('Planning input exceeds its explicit limits');
  unique(
    input.people.map((person) => person.id),
    'people'
  );
  unique(
    input.demands.map((demand) => demand.id),
    'demands'
  );
  unique(
    input.fixedDuties.map((duty) => duty.id),
    'fixed duties'
  );
  if (
    new Set(
      input.fixedDuties.map((duty) => `${duty.personId}/${duty.businessDate}`)
    ).size !== input.fixedDuties.length
  )
    throw new RangeError('Repeated fixed person day');
  const people = new Set(input.people.map((person) => person.id));
  for (const person of input.people) {
    if (
      typeof person.active !== 'boolean' ||
      person.sites.length > 1000 ||
      person.qualifications.length > 1000 ||
      person.unavailable.length > 151 ||
      person.unknownDates.length > 151
    )
      throw new RangeError('Invalid person planning inputs');
    for (const row of [...person.sites, ...person.qualifications]) {
      dayNumber(row.startOn);
      if (row.endOn !== null && dayNumber(row.endOn) < dayNumber(row.startOn))
        throw new RangeError('Invalid eligibility dates');
      if (!identifier('siteId' in row ? row.siteId : row.skillId))
        throw new RangeError('Invalid eligibility reference');
    }
    for (const row of [...person.unavailable, ...person.unknownDates]) {
      dayNumber(row.date);
      if (
        row.date < input.contextStartOn ||
        row.date > input.contextEndOn ||
        !row.codes.length ||
        row.codes.length > 20 ||
        row.codes.some((code) => !identifier(code))
      )
        throw new RangeError('Invalid unavailable context');
    }
  }
  let slots = 0;
  for (const demand of input.demands) {
    if (
      !identifier(demand.siteId) ||
      !identifier(demand.shiftId) ||
      !integer(demand.headcount, 1, 100) ||
      demand.businessDate < input.startOn ||
      demand.businessDate > input.endOn ||
      demand.requiredSkillIds.length > 20
    )
      throw new RangeError('Invalid demand');
    unique(demand.requiredSkillIds, 'required skills');
    if (
      projectPlanningDuty(demand.businessDate, demand.rule).totalMinutes === 0
    )
      throw new RangeError('A staffing demand needs positive planned work');
    slots += demand.headcount;
  }
  if (slots > 1000)
    throw new RangeError('Planning exceeds 1000 staffing slots');
  for (const duty of input.fixedDuties) {
    if (
      !people.has(duty.personId) ||
      !identifier(duty.shiftId) ||
      (duty.siteId !== null && !identifier(duty.siteId)) ||
      duty.businessDate < input.contextStartOn ||
      duty.businessDate > input.contextEndOn
    )
      throw new RangeError('Invalid fixed duty reference');
    projectPlanningDuty(duty.businessDate, duty.rule);
  }
  for (const absence of input.absences) {
    dayNumber(absence.date);
    if (
      !identifier(absence.id) ||
      !people.has(absence.personId) ||
      absence.date < input.contextStartOn ||
      absence.date > input.contextEndOn ||
      !integer(absence.startMinute, 0, 1439) ||
      !integer(absence.endMinute, 1, 1440) ||
      absence.endMinute <= absence.startMinute
    )
      throw new RangeError('Invalid approved absence interval');
  }
  if (
    input.budget &&
    ((input.budget.maxNodes !== undefined &&
      !integer(input.budget.maxNodes, 1, 100000)) ||
      (input.budget.maxChecks !== undefined &&
        !integer(input.budget.maxChecks, 1, 2000000)))
  )
    throw new RangeError('Invalid bounded solver budget');
}
/** Fresh whole-result validation. It does not trust the search's mutable state. */
export function validatePlanningSolution(
  input: PlanningKernelInput,
  assignments: PlanningKernelAssignment[]
) {
  validatePlanningInput(input);
  if (
    assignments.length !==
    input.demands.reduce((sum, demand) => sum + demand.headcount, 0)
  )
    return false;
  const slots = new Set<string>(),
    personDays = new Set<string>(),
    added: PlanningFixedDuty[] = [];
  for (const assignment of assignments) {
    const demand = input.demands.find((row) => row.id === assignment.demandId),
      person = input.people.find((row) => row.id === assignment.personId);
    if (
      !demand ||
      !person ||
      !integer(assignment.position, 0, demand.headcount - 1) ||
      staticRejection(input, person, demand)
    )
      return false;
    const slot = `${demand.id}/${assignment.position}`,
      personDay = `${person.id}/${demand.businessDate}`;
    if (slots.has(slot) || personDays.has(personDay)) return false;
    slots.add(slot);
    personDays.add(personDay);
    const fixed = fixedFor(input, person.id, demand.businessDate);
    if (assignment.source === 'existing') {
      if (!fixed || assignment.fixedDutyId !== fixed.id) return false;
    } else if (assignment.source === 'new') {
      if (fixed || assignment.fixedDutyId !== null) return false;
      added.push({
        id: `generated:${slot}`,
        personId: person.id,
        businessDate: demand.businessDate,
        siteId: demand.siteId,
        shiftId: demand.shiftId,
        rule: demand.rule,
      });
    } else return false;
  }
  return input.people.every(
    (person) =>
      constraintIssues(
        input,
        person.id,
        [...input.fixedDuties, ...added].filter(
          (row) => row.personId === person.id
        )
      ).length === 0
  );
}
