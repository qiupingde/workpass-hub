import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import {
  hrPersonalHolidayObservance as records,
  hrHolidayOccurrence as roots,
} from '@/config/db/hr-holiday-observance-schema';
import type {
  HolidayImpactContext,
  HolidayObservancePreview,
  HolidayOccurrenceReference,
} from '@/config/hr/holiday-observances';
import type { HrContext } from '@/config/hr/types';

import {
  cellKey,
  loadRoster,
  resolveCell,
  sourceGuards,
  sourceStamp,
} from '../roster/data';
import { loadPersonalCalendar } from './calendar';
import {
  componentOptions,
  publishedPhPolicyCondition,
} from './calendar-update';
import { prepareComponentElection } from './elections';
import { prepareImpacts, projectImpacts } from './impacts';
import { resolvePersonalCalendarDays } from './resolution';
import {
  CHANGED,
  date,
  hash,
  holidayGuard,
  HrError,
  id,
  manager,
  version,
} from './shared';

export const previewInput = z
  .object({
    personId: id,
    occurrenceId: id,
    observedOn: date,
    replacesId: id.optional(),
    replacesVersion: version.optional(),
  })
  .strict()
  .refine(
    (v) => !!v.replacesId === !!v.replacesVersion,
    'A replacement requires its original version.'
  );
export type ObservanceRow = typeof records.$inferSelect;
export type OccurrenceRow = typeof roots.$inferSelect;
export async function record(ctx: HrContext, value: unknown) {
  const [row] = await db()
    .select()
    .from(records)
    .where(
      and(eq(records.companyId, ctx.companyId), eq(records.id, id.parse(value)))
    );
  if (!row) throw new HrError('Personal holiday record not found.', 404);
  return row as ObservanceRow;
}
export const occurrenceReference = (
  r: OccurrenceRow,
  canSelect: boolean
): HolidayOccurrenceReference => ({
  id: r.id,
  version: r.version,
  originalOn: r.originalOn,
  status: r.status as 'active' | 'retired',
  calendarVersion: r.lastCalendarVersion,
  canSelect: canSelect && r.status === 'active',
  unavailableCodes: r.status === 'active' ? [] : ['holiday_occurrence_retired'],
});
export function rowGuard(ctx: HrContext, row: ObservanceRow) {
  return holidayGuard(
    ctx,
    sql`exists(select 1 from hr_personal_holiday_observance o where o.company_id=${ctx.companyId} and o.id=${row.id} and o.version=${row.version} and o.status=${row.status})`
  );
}
export async function prepareObservance(
  ctx: HrContext,
  raw: unknown,
  cancelling?: ObservanceRow,
  readOptions: { includeRecords?: boolean } = {}
) {
  await manager(ctx);
  const input = cancelling
    ? {
        personId: cancelling.personId,
        occurrenceId: cancelling.occurrenceId,
        observedOn: cancelling.observedOn,
      }
    : previewInput.parse(raw);
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, input.personId)
      )
    );
  const [occurrence] = await db()
    .select()
    .from(roots)
    .where(
      and(eq(roots.companyId, ctx.companyId), eq(roots.id, input.occurrenceId))
    );
  if (!person || !occurrence)
    throw new HrError('Personal holiday source not found.', 404);
  const replacing = input.replacesId
    ? await record(ctx, input.replacesId)
    : undefined;
  if (
    replacing &&
    (replacing.status !== 'confirmed' ||
      replacing.version !== input.replacesVersion ||
      replacing.personId !== person.id ||
      replacing.occurrenceId !== occurrence.id)
  )
    throw new HrError(CHANGED, 409);
  if (cancelling && cancelling.status !== 'confirmed')
    throw new HrError(
      'Only a current confirmed observation needs a cancellation preview.',
      409
    );
  const dates = [
    ...new Set([
      occurrence.originalOn,
      input.observedOn,
      ...(replacing ? [replacing.originalOn, replacing.observedOn] : []),
    ]),
  ].sort();
  const personal = await loadPersonalCalendar(ctx, person.id, dates);
  const component = personal.calendar.definition.observanceComponentKey ?? null;
  const next = personal.observanceRows.filter(
    (r) => r.id !== (cancelling?.id ?? replacing?.id)
  );
  if (!cancelling)
    next.push({
      id: 'preview-only',
      occurrenceId: occurrence.id,
      originalOn: occurrence.originalOn,
      observedOn: input.observedOn,
      version: 1,
    } as ObservanceRow);
  const after = resolvePersonalCalendarDays({
    dates,
    calendar: personal.calendar.definition,
    occurrences: personal.occurrenceRows.map((r) => ({
      ...r,
      status: r.status as 'active' | 'retired',
    })),
    observances: next,
  });
  const impact = await prepareImpacts(ctx, dates, person.id);
  const election = await prepareComponentElection(
    ctx,
    person.id,
    occurrence,
    occurrence.originalOn,
    cancelling ? null : component,
    replacing?.id
  );
  const options = component ? await componentOptions(ctx, component) : [];
  const roster = await loadRoster(
    ctx,
    [person.id],
    input.observedOn,
    input.observedOn
  );
  const cell = roster.cells.get(cellKey(person.id, input.observedOn))!;
  const resolution = resolveCell(cell),
    selected = resolution.selected;
  const blockers = [...impact.blockers];
  if (!cancelling && person.status !== 'active')
    blockers.push('holiday_person_inactive');
  if (
    !cancelling &&
    (occurrence.status !== 'active' ||
      !personal.calendar.definition.holidays.includes(occurrence.originalOn))
  )
    blockers.push('holiday_occurrence_retired');
  if (!cancelling && occurrence.originalOn === input.observedOn)
    blockers.push('holiday_same_date');
  if (after.some((d) => d.classification === 'conflict'))
    blockers.push(...after.flatMap((d) => d.reasonCodes));
  if (election.blocked) blockers.push('holiday_component_already_selected');
  if (
    !cancelling &&
    component &&
    !options.some((o) => o.key === component && o.canSelect)
  )
    blockers.push('holiday_component_policy_unavailable');
  const context: HolidayImpactContext = cancelling
    ? { mode: 'cancel', id: cancelling.id, version: cancelling.version }
    : { mode: 'confirm', ...input };
  const fingerprint = hash({
    context,
    person: [person.id, person.version, person.status],
    calendar: personal.confirmationFingerprint,
    impact: impact.fingerprint,
    component,
    roster: sourceStamp(cell),
    original: occurrence,
    replacing: replacing ? [replacing.id, replacing.version] : null,
  });
  // The impacts endpoint fetches its requested page itself; commands only need
  // the source guard. Neither needs to load and validate page one a second time.
  const firstPage =
    readOptions.includeRecords === false
      ? { items: [], total: 0 }
      : await impact.page({ page: 1, pageSize: 20 });
  const result: HolidayObservancePreview = {
    personId: person.id,
    occurrence: occurrenceReference(occurrence, true),
    observedOn: input.observedOn,
    targetSchedule: {
      status:
        resolution.status === 'conflict' ||
        (selected && selected.targetKind !== 'unassigned' && !selected.rule)
          ? 'unknown'
          : (selected?.rule?.dayType ?? 'unassigned'),
      source: selected
        ? {
            recordType: selected.recordType,
            id: selected.id,
            version: selected.version,
            personId: person.id,
            businessDate: input.observedOn,
            canOpenRecord: true,
          }
        : null,
      reasonCodes:
        resolution.status === 'conflict'
          ? ['holiday_target_schedule_unknown']
          : [],
    },
    confirmationMeaning: 'holiday_classification_only',
    sourceFingerprint: fingerprint,
    impactContext: context,
    before: personal.days,
    after,
    impacts: impact.counts,
    records: firstPage.items,
    recordsTruncated: firstPage.total > firstPage.items.length,
    blockerCodes: [...new Set(blockers)],
    warningCodes: [
      ...new Set([
        ...impact.warnings,
        ...(!component ? ['holiday_component_not_configured'] : []),
        ...(resolution.status === 'conflict'
          ? ['holiday_target_schedule_unknown']
          : []),
      ]),
    ],
    canConfirm: !blockers.length,
  };
  await manager(ctx);
  return {
    input,
    result,
    personal,
    person,
    occurrence,
    replacing,
    component,
    election,
    impact,
    dates,
    guards: () => [
      ...personal.guards(),
      ...impact.guards(),
      ...election.guards(),
      holidayGuard(
        ctx,
        sql`exists(select 1 from hr_person p where p.company_id=${ctx.companyId} and p.id=${person.id} and p.version=${person.version} ${cancelling ? sql`` : sql`and p.status='active'`})`
      ),
      ...sourceGuards(ctx, [cell]),
      replacing ? rowGuard(ctx, replacing) : undefined,
      cancelling ? rowGuard(ctx, cancelling) : undefined,
      !cancelling && component
        ? holidayGuard(ctx, publishedPhPolicyCondition(ctx, component))
        : undefined,
    ],
  };
}
