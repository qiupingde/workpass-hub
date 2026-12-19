import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany, hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import { hrOrganizationUnit } from '@/config/db/hr-org-schema';
import type {
  LeaveEligibility,
  LeaveEligibilityCode,
} from '@/config/hr/leave-eligibility';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import {
  personOrganizationGuard,
  resolvePersonOrganization,
} from '../organization/facts';
import { companyGuard } from './shared';

export type EmploymentPeriod = {
  id: string;
  version: number;
  startOn: string;
  endOn: string | null;
  status: string;
};
type Period = { start: number; end: number };
const day = (iso: string) => Date.parse(iso + 'T00:00:00Z') / 86400000;

/** Validate tenant ownership and active references both before and during publication. */
export async function validateEligibilityReferences(
  ctx: HrContext,
  rule: LeaveEligibility | undefined
) {
  if (!rule) return [];
  const conditions = [
    sql`(select count(*) from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.status}<>'inactive' and ${hrPerson.id} in (select value from json_each(${JSON.stringify(rule.personIds)})))=${rule.personIds.length}`,
    sql`(select count(*) from ${hrOrganizationUnit} where ${hrOrganizationUnit.companyId}=${ctx.companyId} and ${hrOrganizationUnit.kind}='department' and ${hrOrganizationUnit.active}=1 and ${hrOrganizationUnit.id} in (select value from json_each(${JSON.stringify(rule.departmentIds)})))=${rule.departmentIds.length}`,
    sql`(select count(*) from ${hrOrganizationUnit} where ${hrOrganizationUnit.companyId}=${ctx.companyId} and ${hrOrganizationUnit.kind}='position' and ${hrOrganizationUnit.active}=1 and ${hrOrganizationUnit.id} in (select value from json_each(${JSON.stringify(rule.positionIds)})))=${rule.positionIds.length}`,
  ];
  const [valid] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(and(eq(hrCompany.id, ctx.companyId), ...conditions))
    .limit(1);
  if (!valid)
    throw new HrError(
      'Policy eligibility references an unavailable company attribute.'
    );
  return conditions.map((condition) =>
    companyGuard(
      ctx,
      condition,
      'Policy eligibility references an unavailable company attribute.'
    )
  );
}

/** Adjacent/overlapping employments form one continuous spell; a rehire after a gap starts over. */
export function continuousEmployment(rows: EmploymentPeriod[]): Period[] {
  const periods = rows
    .filter(
      (row) =>
        ['active', 'ended'].includes(row.status) &&
        (row.status !== 'ended' || row.endOn)
    )
    .map((row) => ({
      start: day(row.startOn),
      end: row.endOn ? day(row.endOn) : Infinity,
    }))
    .filter((row) => Number.isFinite(row.start) && row.end >= row.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Period[] = [];
  for (const period of periods) {
    const prior = merged.at(-1);
    if (prior && period.start <= prior.end + 1)
      prior.end = Math.max(prior.end, period.end);
    else merged.push({ ...period });
  }
  return merged;
}

export function evaluateEligibility(
  rule: LeaveEligibility | undefined,
  personId: string,
  facts: { departmentIds: string[]; positionIds: string[] },
  employment: EmploymentPeriod[],
  startOn: string,
  endOn: string
): LeaveEligibilityCode[] {
  if (!rule) return [];
  const tests: boolean[] = [];
  if (rule.personIds.length) tests.push(rule.personIds.includes(personId));
  if (rule.departmentIds.length)
    tests.push(
      rule.departmentIds.some((id) => facts.departmentIds.includes(id))
    );
  if (rule.positionIds.length)
    tests.push(rule.positionIds.some((id) => facts.positionIds.includes(id)));
  const results: LeaveEligibilityCode[] = [];
  if (
    tests.length &&
    !(rule.mode === 'all' ? tests.every(Boolean) : tests.some(Boolean))
  )
    results.push('not_in_scope');
  if (rule.requireEmployment) {
    const first = day(startOn),
      last = day(endOn);
    const spell = continuousEmployment(employment).find(
      (entry) => entry.start <= first && entry.end >= last
    );
    if (!spell) results.push('employment_required');
    else if (first < spell.start + rule.waitingDays)
      results.push('waiting_period');
  }
  return results;
}

/** Checks recorded employment coverage; an open-ended active spell is treated
 * as continuing, not as proof that future employment will actually occur. */
export function annualFullGrantAllowed(
  employment: EmploymentPeriod[],
  year: number
): boolean {
  const first = day(`${year}-01-01`),
    last = day(`${year}-12-31`);
  return continuousEmployment(employment).some(
    (entry) => entry.start <= first && entry.end >= last
  );
}

export async function loadLeaveEligibility(
  ctx: HrContext,
  personId: string,
  rule: LeaveEligibility | undefined,
  startOn: string,
  endOn: string
) {
  if (!rule)
    return {
      reasons: [] as LeaveEligibilityCode[],
      source: undefined,
      guards: () => [],
    };
  const [organization, employment] = await Promise.all([
    resolvePersonOrganization(ctx, personId),
    db()
      .select({
        id: hrEmployment.id,
        version: hrEmployment.version,
        startOn: hrEmployment.startOn,
        endOn: hrEmployment.endOn,
        status: hrEmployment.status,
      })
      .from(hrEmployment)
      .where(
        and(
          eq(hrEmployment.companyId, ctx.companyId),
          eq(hrEmployment.personId, personId),
          inArray(hrEmployment.status, ['active', 'ended'])
        )
      )
      .orderBy(asc(hrEmployment.id)),
  ]);
  const reasons = evaluateEligibility(
    rule,
    personId,
    organization,
    employment,
    startOn,
    endOn
  );
  return {
    reasons,
    source: { organization, employment },
    guards: () => [
      personOrganizationGuard(ctx, organization),
      companyGuard(
        ctx,
        sql`
    (select count(*) from ${hrEmployment} where ${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId} and ${hrEmployment.status} in ('active','ended'))=${employment.length}
    and not exists(select 1 from ${hrEmployment} where ${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId} and ${hrEmployment.status} in ('active','ended') and not exists(
      select 1 from json_each(${JSON.stringify(employment)}) e where json_extract(e.value,'$.id')=${hrEmployment.id}
      and json_extract(e.value,'$.version')=${hrEmployment.version} and json_extract(e.value,'$.startOn')=${hrEmployment.startOn}
      and json_extract(e.value,'$.endOn') is ${hrEmployment.endOn} and json_extract(e.value,'$.status')=${hrEmployment.status}))`,
        'Employment changed. Preview again before continuing.'
      ),
    ],
  };
}

/** Advisory only: warn when a known finite employment spell ends before the
 * requested end and no continuous recorded spell covers the whole request. */
export async function hasKnownEmploymentEndConflict(
  ctx: HrContext,
  personId: string,
  startOn: string,
  endOn: string
): Promise<boolean> {
  const rows = await db()
    .select({
      id: hrEmployment.id,
      version: hrEmployment.version,
      startOn: hrEmployment.startOn,
      endOn: hrEmployment.endOn,
      status: hrEmployment.status,
    })
    .from(hrEmployment)
    .where(
      and(
        eq(hrEmployment.companyId, ctx.companyId),
        eq(hrEmployment.personId, personId),
        inArray(hrEmployment.status, ['active', 'ended'])
      )
    );
  const spells = continuousEmployment(rows);
  const start = day(startOn),
    end = day(endOn);
  return (
    !spells.some((spell) => spell.start <= start && spell.end >= end) &&
    spells.some(
      (spell) =>
        Number.isFinite(spell.end) && spell.end < end && spell.start <= end
    )
  );
}
