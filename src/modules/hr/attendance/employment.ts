import { and, asc, eq, sql, type SQLWrapper } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

/** The end date is inclusive. Historical ended spells remain valid for their
 * dates; a future/planned spell is not yet authorization to start work.
 * People without any employment records retain legacy admission behaviour. */
export function employmentAttendanceCondition(
  ctx: Pick<HrContext, 'companyId'>,
  personId: string | SQLWrapper,
  day: string
) {
  return sql`(not exists(select 1 from ${hrEmployment} where ${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId}) or exists(select 1 from ${hrEmployment} where ${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId} and ${hrEmployment.status} in ('active','ended') and (${hrEmployment.status} <> 'ended' or ${hrEmployment.endOn} is not null) and ${hrEmployment.startOn}<=${day} and (${hrEmployment.endOn} is null or ${hrEmployment.endOn}>=${day})))`;
}

export async function employmentAllowsAttendance(
  ctx: HrContext,
  personId: string,
  day: string
) {
  const [person] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, personId),
        employmentAttendanceCondition(ctx, personId, day)
      )
    )
    .limit(1);
  return !!person;
}

/** Stable, tenant-scoped input for derived absence decisions; no employment row
 * retains the historical behaviour and is represented as unknown. */
export type AttendanceEmploymentRow = {
  id: string;
  personId: string;
  version: number;
  status: string;
  startOn: string;
  endOn: string | null;
};
export async function attendanceEmploymentSnapshot(
  ctx: Pick<HrContext, 'companyId'>,
  personIds: string[]
): Promise<AttendanceEmploymentRow[]> {
  if (!personIds.length) return [];
  return db()
    .select({
      id: hrEmployment.id,
      personId: hrEmployment.personId,
      version: hrEmployment.version,
      status: hrEmployment.status,
      startOn: hrEmployment.startOn,
      endOn: hrEmployment.endOn,
    })
    .from(hrEmployment)
    .where(
      and(
        eq(hrEmployment.companyId, ctx.companyId),
        sql`${hrEmployment.personId} in (select value from json_each(${JSON.stringify(personIds)}))`
      )
    )
    .orderBy(asc(hrEmployment.personId), asc(hrEmployment.id));
}
export function attendanceEmploymentInScope(
  rows: AttendanceEmploymentRow[],
  personId: string,
  day: string
): boolean | null {
  const spells = rows.filter((row) => row.personId === personId);
  if (!spells.length) return null;
  return spells.some(
    (row) =>
      ['active', 'ended'].includes(row.status) &&
      (row.status !== 'ended' || row.endOn !== null) &&
      row.startOn <= day &&
      (row.endOn === null || row.endOn >= day)
  );
}
