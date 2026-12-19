import type { PlanningKernelInput } from './kernel-contract';
import { hash } from './shared';

/** Publication adds its own reviewed assignments. Compare the adopted plan, not
 * the pre-publication candidate set; display names and actual time are separate. */
export function plannedSemantic(input: PlanningKernelInput, personId?: string) {
  const duties = input.fixedDuties
    .filter((d) => !personId || d.personId === personId)
    .map((d) => ({
      id: d.id,
      personId: d.personId,
      businessDate: d.businessDate,
      siteId: d.siteId,
      shiftId: d.shiftId,
      rule: d.rule,
    }))
    .sort((a, b) =>
      `${a.personId}:${a.businessDate}:${a.id}`.localeCompare(
        `${b.personId}:${b.businessDate}:${b.id}`
      )
    );
  return hash({
    startOn: input.startOn,
    endOn: input.endOn,
    contextStartOn: input.contextStartOn,
    contextEndOn: input.contextEndOn,
    constraints: input.constraints,
    duties,
    unknown: input.people
      .filter((p) => !personId || p.id === personId)
      .map((p) => ({ id: p.id, unknownDates: p.unknownDates }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}
