import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrAttendanceCalculation } from '@/config/db/hr-attendance-schema';
import { hrLeaveCalendar } from '@/config/db/hr-leave-management-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type {
  EntitlementPhSourceCandidate,
  EntitlementSourceInput,
  EntitlementSourceReference,
} from '@/config/hr/leave-entitlements';
import type { HrContext } from '@/config/hr/types';

import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { prepareComponentElection } from '../holiday-observances/elections';
import { calculateSchedule } from '../scheduling/calculation';
import { loadQuantitySources } from '../work-quantities/source-data';
import {
  clock,
  date,
  entitlementGuard,
  funding,
  hash,
  HrError,
  id,
  manager,
  pageResult,
  paging,
  type PolicyRow,
} from './shared';

export const sourceInput = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('manual_confirmation'),
      reference: z.string().trim().min(1).max(120),
    })
    .strict(),
  z.object({ kind: z.literal('public_holiday'), holidayOn: date }).strict(),
  z
    .object({
      kind: z.literal('approved_ph_work'),
      holidayOn: date,
      calculationId: id,
    })
    .strict(),
]);
export const baseReference = (kind: string): EntitlementSourceReference => ({
  kind,
  label: kind,
  businessDate: null,
  holidayOn: null,
  calculationId: null,
  legacyBalanceId: null,
  requestId: null,
  canOpenRecord: false,
  sourceCurrent: null,
  verifiedRawPhMinutes: null,
});

export async function verifyPhWork(
  ctx: HrContext,
  personId: string,
  holidayOn: string,
  calculationId: string,
  loaded?: Awaited<ReturnType<typeof loadQuantitySources>>
) {
  const [row] = loaded
    ? [loaded.calcRows.find((c) => c.id === calculationId)]
    : await db()
        .select()
        .from(hrAttendanceCalculation)
        .where(
          and(
            eq(hrAttendanceCalculation.companyId, ctx.companyId),
            eq(hrAttendanceCalculation.personId, personId),
            eq(hrAttendanceCalculation.id, calculationId)
          )
        );
  if (!row)
    throw new HrError(
      'Approved public-holiday work source was not found.',
      404
    );
  const input =
    loaded ??
    (await loadQuantitySources(ctx, {
      personId,
      startOn: row.businessDate,
      endOn: row.businessDate,
    }));
  const rich = input.sources.richDays.find(
    (r) => r.calculationId === calculationId
  );
  if (rich?.status !== 'verified')
    throw new HrError(
      'Public-holiday work requires a complete unchanged approved attendance source.',
      409
    );
  const saved = JSON.parse(row.resultJson) as AttendanceCalculation;
  const offset =
    ((Date.parse(holidayOn + 'T00:00:00Z') -
      Date.parse(row.businessDate + 'T00:00:00Z')) /
      86400000) *
    1440;
  if (![0, 1440].includes(offset))
    throw new HrError('The chosen holiday is outside this attendance source.');
  const rule =
    saved.source.scheduleSource?.effectiveRule ??
    saved.shift!.definition.days.find(
      (d) =>
        d.weekday ===
        (new Date(row.businessDate + 'T00:00:00Z').getUTCDay() || 7)
    );
  if (!rule)
    throw new HrError(
      'Public-holiday work requires a complete unchanged approved attendance source.',
      409
    );
  const observed = saved.observed
    .map((v) => ({
      startMinute: Math.max(v.startMinute, offset),
      endMinute: Math.min(v.endMinute, offset + 1440),
    }))
    .filter((v) => v.endMinute > v.startMinute);
  const r = calculateSchedule({
    businessDate: row.businessDate,
    rule,
    definition: saved.shift!.definition,
    observed,
    actualBreaks: saved.actualBreaks,
    earlyOvertimeConfirmed: saved.earlyOvertimeConfirmed,
    lateOvertimeConfirmed: saved.lateOvertimeConfirmed,
    calendar: saved.calendar,
    approvedLeave: saved.source.approvedLeave,
  });
  const raw = r.rawBuckets?.publicHolidayMinutes;
  if (r.blockers.length || !raw)
    throw new HrError(
      'The chosen date has no verified public-holiday work minutes.'
    );
  return {
    reference: {
      ...baseReference('approved_ph_work'),
      businessDate: row.businessDate,
      holidayOn,
      calculationId,
      canOpenRecord: true,
      sourceCurrent: true,
      verifiedRawPhMinutes: raw,
    },
    snapshot: {
      calculationId,
      holidayOn,
      rawMinutes: raw,
      state: input.sourceState,
    },
    guards: input.guards,
  };
}
export async function prepareSource(
  ctx: HrContext,
  personId: string,
  policy: PolicyRow,
  source: EntitlementSourceInput
) {
  const f = funding(policy);
  if (f.manualSourceKind !== source.kind)
    throw new HrError('The grant source does not match the published policy.');
  if (source.kind === 'manual_confirmation')
    return {
      reference: {
        ...baseReference(source.kind),
        label: source.reference,
        sourceCurrent: true,
      },
      snapshot: source,
      claimKey: `manual:${policy.key}:${source.reference}`,
      guards: () => [],
      electionSteps: (_q: ReturnType<typeof db>, _lotId: string) => [],
    };
  const c = await clock(ctx);
  const personal = await loadPersonalCalendar(
    ctx,
    personId,
    [source.holidayOn],
    c.calendar
  );
  const day = personal.days[0];
  if (
    day.holiday !== true ||
    day.workingOverride !== false ||
    day.classification === 'conflict'
  )
    throw new HrError(
      'Select a public holiday in the current company calendar.'
    );
  const calendarGuard = () =>
    entitlementGuard(
      ctx,
      c.calendar.version
        ? sql`exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId} and ${hrLeaveCalendar.version}=${c.calendar.version})`
        : sql`not exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId})`
    );
  const selected = day.sources.filter((s) => s.observedOn === source.holidayOn);
  if (selected.length !== 1)
    throw new HrError(
      'Personal holiday calendar sources conflict. Ask HR to resolve them before continuing.',
      409
    );
  const originalOn = selected[0].originalOn;
  const occurrence =
    personal.occurrenceRows.find((r) => r.id === selected[0].occurrenceId) ??
    null;
  const election = await prepareComponentElection(
    ctx,
    personId,
    occurrence,
    originalOn,
    c.calendar.definition.observanceComponentKey === f.electionGroup
      ? f.electionGroup
      : null
  );
  if (election.blocked)
    throw new HrError(
      'This public-holiday component has already been selected.',
      409
    );
  const claimKey = `ph:${originalOn}:${f.electionGroup}`;
  const electionSteps = (q: ReturnType<typeof db>, lotId: string) =>
    election.write(q, 'lot', lotId);
  if (source.kind === 'public_holiday')
    return {
      reference: {
        ...baseReference(source.kind),
        holidayOn: source.holidayOn,
        sourceCurrent: true,
      },
      snapshot: {
        source,
        calendar: c.calendar.definition,
        holidaySource: selected[0],
        calendarSemantics: personal.semanticFingerprint,
      },
      claimKey,
      guards: () => [
        calendarGuard(),
        ...personal.guards(),
        ...election.guards(),
      ],
      electionSteps,
    };
  const ph = await verifyPhWork(
    ctx,
    personId,
    source.holidayOn,
    source.calculationId
  );
  return {
    ...ph,
    snapshot: {
      ...ph.snapshot,
      holidaySource: selected[0],
      calendarSemantics: personal.semanticFingerprint,
    },
    claimKey,
    guards: () => [
      calendarGuard(),
      ...personal.guards(),
      ...election.guards(),
      ...ph.guards(),
    ],
    electionSteps,
  };
}
export async function phSources(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const p = paging.parse(raw),
    personId = id.parse(raw.personId),
    holidayOn = date.parse(raw.holidayOn),
    before = new Date(Date.parse(holidayOn + 'T00:00:00Z') - 86400000)
      .toISOString()
      .slice(0, 10);
  const where = sql`${hrAttendanceCalculation.companyId}=${ctx.companyId} and ${hrAttendanceCalculation.personId}=${personId} and ${hrAttendanceCalculation.businessDate}>=${before} and ${hrAttendanceCalculation.businessDate}<=${holidayOn}`;
  const [count] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(hrAttendanceCalculation)
    .where(where);
  const rows = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(where)
    .orderBy(hrAttendanceCalculation.createdAt, hrAttendanceCalculation.id)
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  let loaded: Awaited<ReturnType<typeof loadQuantitySources>> | undefined;
  try {
    loaded = await loadQuantitySources(ctx, {
      personId,
      startOn: before,
      endOn: holidayOn,
    });
  } catch (e) {
    if (!(e instanceof HrError)) throw e;
  }
  const items: EntitlementPhSourceCandidate[] = [];
  for (const row of rows) {
    let minutes: number | null = null;
    const reasons: string[] = [];
    try {
      if (!loaded)
        throw new HrError(
          'Public-holiday work requires a complete unchanged approved attendance source.',
          409
        );
      minutes = (await verifyPhWork(ctx, personId, holidayOn, row.id, loaded))
        .reference.verifiedRawPhMinutes;
    } catch (e) {
      if (!(e instanceof HrError)) throw e;
      reasons.push('entitlement_ph_source_unavailable');
    }
    items.push({
      calculationId: row.id,
      personId,
      businessDate: row.businessDate,
      holidayOn,
      verifiedRawPhMinutes: minutes,
      canSelect: !reasons.length,
      reasonCodes: reasons,
      createdAt: row.createdAt,
    });
  }
  await manager(ctx);
  return pageResult(items, Number(count.n), p);
}
