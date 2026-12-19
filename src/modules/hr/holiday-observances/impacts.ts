import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HolidayImpactRecord } from '@/config/hr/holiday-observances';
import type { HrContext } from '@/config/hr/types';

import { leaveReadCondition } from '../leave-management/scope';
import { readBatch } from '../read-batch';
import { timesheetReadCondition } from '../time-access';
import { CHANGED, hash, holidayGuard, HrError } from './shared';

type ImpactRow = {
  recordType: HolidayImpactRecord['recordType'];
  id: string;
  version: number;
  status: string;
  code: string;
  blocking: number;
};
/** Same source predicate is used by preview, paginated explanation and final adoption guards. */
export function impactQuery(
  ctx: HrContext,
  dates: readonly string[],
  personId?: string
): SQL {
  const days = JSON.stringify([...new Set(dates)].sort());
  const person = (field: SQL) =>
    personId ? sql`${field}=${personId}` : sql`1`;
  return sql`
    select 'leave' as recordType,l.id,l.version,l.status,'holiday_leave_adopted' as code,1 as blocking
    from hr_leave_request l where l.company_id=${ctx.companyId} and ${person(sql`l.person_id`)} and l.status in ('pending','approved')
      and exists(select 1 from json_each(${days}) d where d.value between l.start_on and l.end_on and (
        not exists(select 1 from hr_leave_managed_request m where m.request_id=l.id and m.company_id=l.company_id)
        or exists(select 1 from hr_leave_segment s where s.request_id=l.id and s.company_id=l.company_id and s.date=d.value and s.charge_minutes>0)))
    union all
    select 'timesheet',t.id,t.version,t.status,case when t.status='draft' then 'holiday_time_draft' else 'holiday_time_adopted' end,case when t.status='draft' then 0 else 1 end
    from hr_timesheet t where t.company_id=${ctx.companyId} and ${person(sql`t.person_id`)} and t.status in ('draft','submitted','approved') and (
      t.date in (select value from json_each(${days})) or exists(select 1 from hr_attendance_timesheet_link link join hr_attendance_calculation c on c.id=link.calculation_id and c.company_id=link.company_id
        where link.company_id=t.company_id and link.person_id=t.person_id and link.timesheet_id=t.id
        and exists(select 1 from json_each(${days}) d where d.value=c.business_date or (d.value=date(c.business_date,'+1 day') and max(
          coalesce(json_extract(c.result_json,'$.source.scheduleSource.effectiveRule.endMinute'),(select json_extract(rule.value,'$.endMinute') from json_each(c.result_json,'$.shift.definition.days') rule where json_extract(rule.value,'$.weekday')=case cast(strftime('%w',c.business_date) as integer) when 0 then 7 else cast(strftime('%w',c.business_date) as integer) end limit 1),0),
          coalesce((select max(json_extract(w.value,'$.endMinute')) from json_each(c.result_json,'$.observed') w),0),
          coalesce((select max(json_extract(b.value,'$.endMinute')) from json_each(c.result_json,'$.actualBreaks') b),0)
        )>1440))))
    union all
    select 'quantity_statement',s.id,s.version,s.status,case when s.status='confirmed' then 'holiday_quantity_adopted' else 'holiday_quantity_draft' end,case when s.status='confirmed' then 1 else 0 end
    from hr_work_quantity_statement s where s.company_id=${ctx.companyId} and ${person(sql`s.person_id`)} and s.status in ('draft','confirmed')
      and exists(select 1 from json_each(${days}) d where d.value between s.start_on and s.end_on)
    union all
    select 'entitlement_lot',e.id,e.version,e.status,'holiday_entitlement_adopted',1
    from hr_leave_entitlement_lot e where e.company_id=${ctx.companyId} and ${person(sql`e.person_id`)} and e.source_kind in ('public_holiday','approved_ph_work')
      and (json_extract(e.source_json,'$.reference.holidayOn') in (select value from json_each(${days})) or substr(e.source_claim_key,4,10) in (select value from json_each(${days})))
      and (e.reserved_ticks>0 or e.used_ticks>0 or e.transferred_out_ticks>0)
    union all
    select 'payroll',p.id,p.version,p.status,'holiday_payroll_frozen',1
    from hr_payroll p where p.company_id=${ctx.companyId} and ${person(sql`p.person_id`)} and p.status='approved'
      and p.period in (select distinct substr(value,1,7) from json_each(${days}))`;
}

export async function prepareImpacts(
  ctx: HrContext,
  dates: readonly string[],
  personId?: string
) {
  const query = impactQuery(ctx, dates, personId);
  const rows = (await db()
    .select({
      recordType: sql<ImpactRow['recordType']>`recordType`,
      id: sql<string>`id`,
      version: sql<number>`version`,
      status: sql<string>`status`,
      code: sql<string>`code`,
      blocking: sql<number>`blocking`,
    })
    .from(sql`(${query})`)
    .orderBy(sql`recordType`, sql`id`)
    .limit(5001)) as ImpactRow[];
  if (rows.length > 5000)
    throw new HrError(
      'Personal holiday impacts exceed 5000 records. Select a narrower change.',
      409
    );
  const fingerprint = hash(rows);
  const condition = sql`not exists(select 1 from (${query}) adopted where adopted.blocking=1)`;
  const captured = JSON.stringify(
    rows.map((r) => ({ t: r.recordType, i: r.id, v: r.version, s: r.status }))
  );
  // EXCEPT builds one set instead of re-parsing the entire captured JSON for
  // every live row. The count also rejects removals while EXCEPT detects any
  // changed identity/version/status, including same-count replacements.
  const unchanged = sql`(select count(*) from (${query}) captured_rows)=${rows.length} and not exists(
    select recordType,id,version,status from (${query}) actual
    except select json_extract(saved.value,'$.t'),json_extract(saved.value,'$.i'),json_extract(saved.value,'$.v'),json_extract(saved.value,'$.s') from json_each(${captured}) saved)`;
  return {
    rows,
    fingerprint,
    blockers: [...new Set(rows.filter((r) => r.blocking).map((r) => r.code))],
    warnings: [...new Set(rows.filter((r) => !r.blocking).map((r) => r.code))],
    counts: [...new Set(rows.map((r) => r.recordType))].map((recordType) => ({
      recordType,
      count: rows.filter((r) => r.recordType === recordType).length,
    })),
    page: (
      page: { page: number; pageSize: number },
      type: ImpactRow['recordType'] | null = null
    ) => impactPage(ctx, query, page, type, unchanged),
    guards: () => [
      holidayGuard(ctx, unchanged),
      holidayGuard(
        ctx,
        condition,
        'Personal holiday dates have adopted records. Resolve them before continuing.'
      ),
    ],
  };
}

/** Authorization precedes COUNT and pagination. Unreadable dependencies remain
 * in the separate safe impact counts/blockers, never as navigable page rows. */
async function impactPage(
  ctx: HrContext,
  query: SQL,
  page: { page: number; pageSize: number },
  type: ImpactRow['recordType'] | null,
  unchanged: SQL
) {
  const visible = sql`(
    (visible.recordType='leave' and visible.id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveReadCondition(ctx)}))
    or (visible.recordType='timesheet' and visible.id in (select ${hrTimesheet.id} from ${hrTimesheet} where ${timesheetReadCondition(ctx)}))
    or (visible.recordType='quantity_statement' and ${ctx.permissions.includes('work_quantities.manage') ? 1 : 0}=1)
    or (visible.recordType='entitlement_lot' and ${ctx.permissions.includes('leave.entitlement') ? 1 : 0}=1))`;
  const where = and(
    visible,
    type ? sql`visible.recordType=${type}` : undefined
  );
  const [rows, [count]] = await readBatch<[ImpactRow[], Array<{ n: number }>]>([
    db()
      .select({
        recordType: sql<ImpactRow['recordType']>`visible.recordType`,
        id: sql<string>`visible.id`,
        version: sql<number>`visible.version`,
        status: sql<string>`visible.status`,
        code: sql<string>`visible.code`,
        blocking: sql<number>`visible.blocking`,
      })
      .from(sql`(${query}) visible`)
      .where(where)
      .orderBy(sql`visible.recordType`, sql`visible.id`)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(sql`(${query}) visible`)
      .where(where),
  ]);
  const items = await projectImpacts(ctx, rows);
  if (items.some((i) => !i.canOpenRecord)) throw new HrError(CHANGED, 409);
  const [fresh] = await db()
    .select({ ok: sql<number>`case when ${unchanged} then 1 else 0 end` })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (fresh?.ok !== 1) throw new HrError(CHANGED, 409);
  return { items, total: Number(count.n), ...page };
}

export async function projectImpacts(
  ctx: HrContext,
  rows: readonly ImpactRow[]
): Promise<HolidayImpactRecord[]> {
  const leaveIds = rows
      .filter((r) => r.recordType === 'leave')
      .map((r) => r.id),
    timeIds = rows.filter((r) => r.recordType === 'timesheet').map((r) => r.id);
  const [leaves, times] = await readBatch<
    [Array<{ id: string; personId: string }>, Array<{ id: string }>]
  >([
    db()
      .select({ id: hrLeaveRequest.id, personId: hrLeaveRequest.personId })
      .from(hrLeaveRequest)
      .where(
        and(
          leaveReadCondition(ctx),
          sql`${hrLeaveRequest.id} in (select value from json_each(${JSON.stringify(leaveIds)}))`
        )
      ),
    db()
      .select({ id: hrTimesheet.id })
      .from(hrTimesheet)
      .where(
        and(
          timesheetReadCondition(ctx),
          sql`${hrTimesheet.id} in (select value from json_each(${JSON.stringify(timeIds)}))`
        )
      ),
  ]);
  return rows.map((r) => {
    const leave = leaves.find((l) => l.id === r.id);
    const readable =
      r.recordType === 'leave'
        ? !!leave
        : r.recordType === 'timesheet'
          ? times.some((t) => t.id === r.id)
          : r.recordType === 'payroll'
            ? false
            : r.recordType === 'quantity_statement'
              ? ctx.permissions.includes('work_quantities.manage')
              : ctx.permissions.includes('leave.entitlement');
    return {
      recordType: r.recordType,
      id: readable ? r.id : null,
      canOpenRecord: readable,
      code: r.code,
      ...(leave
        ? {
            leaveDetailScope:
              leave.personId === ctx.personId
                ? ('mine' as const)
                : ('review' as const),
          }
        : {}),
    };
  });
}
