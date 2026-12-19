import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
} from '@/config/db/hr-attendance-schema';
import type { HrContext } from '@/config/hr/types';

import { companyGuard } from './shared';

/** Raw unapproved evidence, never an effective clock or payroll authorization. */
export type PendingFaceClock = {
  eventId: string;
  outcomeVersion: number;
  clientSessionId: string;
  siteId: string;
  businessDate: string;
  receivedAt: number;
};

// Match the same predicate for reading and the final transaction guard. More
// than one candidate is ambiguous and must never be silently selected.
function pendingCandidates(companyId: string, personId: string) {
  return sql`e.company_id=${companyId} and e.person_id=${personId}
    and e.source='face_verified' and e.kind='clock_in'
    and o.company_id=${companyId} and o.person_id=${personId}
    and o.disposition='review_required' and o.excluded=0
    and not exists (select 1 from hr_attendance_event oe
      join hr_attendance_event_outcome oo on oo.event_id=oe.id and oo.company_id=oe.company_id and oo.person_id=oe.person_id
      where oe.company_id=e.company_id and oe.person_id=e.person_id and oe.client_session_id=e.client_session_id
        and oe.kind='clock_out' and oo.excluded=0 and oo.disposition in ('accepted','review_required'))`;
}

export async function pendingFaceClockState(
  ctx: HrContext
): Promise<{ pending: PendingFaceClock | null; ambiguous: boolean }> {
  if (!ctx.personId) return { pending: null, ambiguous: false };
  const condition = pendingCandidates(ctx.companyId, ctx.personId);
  const rows = await db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      and(
        eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id),
        eq(hrAttendanceEventOutcome.companyId, hrAttendanceEvent.companyId),
        eq(hrAttendanceEventOutcome.personId, hrAttendanceEvent.personId)
      )
    )
    .where(
      sql`${hrAttendanceEvent.id} in (select e.id from hr_attendance_event e join hr_attendance_event_outcome o on o.event_id=e.id where ${condition})`
    )
    .limit(2);
  if (rows.length !== 1) return { pending: null, ambiguous: rows.length > 1 };
  const { event, outcome } = rows[0];
  return {
    ambiguous: false,
    pending: {
      eventId: event.id,
      outcomeVersion: outcome.version,
      clientSessionId: event.clientSessionId,
      siteId: event.siteId,
      businessDate: event.businessDate,
      receivedAt: event.receivedAt,
    },
  };
}

export async function pendingFaceClock(
  ctx: HrContext
): Promise<PendingFaceClock | null> {
  return (await pendingFaceClockState(ctx)).pending;
}

export function pendingFaceClockGuard(
  ctx: HrContext,
  pending: PendingFaceClock
) {
  const personId = ctx.personId || '';
  const condition = pendingCandidates(ctx.companyId, personId);
  return companyGuard(
    ctx,
    sql`(select count(*) from hr_attendance_event e join hr_attendance_event_outcome o on o.event_id=e.id where ${condition})=1
    and exists(select 1 from hr_attendance_event e join hr_attendance_event_outcome o on o.event_id=e.id where ${condition} and e.id=${pending.eventId} and o.version=${pending.outcomeVersion} and e.client_session_id=${pending.clientSessionId} and e.site_id=${pending.siteId})
    and not exists(select 1 from hr_clock_session c where c.company_id=${ctx.companyId} and c.person_id=${personId} and c.ended_at is null)`,
    'Pending attendance changed. Refresh and try again.'
  );
}
