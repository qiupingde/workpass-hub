import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrAssignment, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import {
  hrWorkLimitEvaluation as evaluations,
  hrWorkLimitException as exceptions,
} from '@/config/db/hr-work-limit-schema';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, HrError } from '../core';
import { current, id } from './shared';

export function targetScopeCondition(ctx: HrContext, targetsJson: SQL) {
  return sql`not exists(select 1 from json_each(${targetsJson}) t where not exists(select 1 from ${hrPerson} p where p.id=json_extract(t.value,'$.personId') and p.company_id=${ctx.companyId}) or not exists(select 1 from ${hrSite} s where s.id=json_extract(t.value,'$.siteId') and s.company_id=${ctx.companyId}) ${ctx.role === 'foreman' ? sql`or not exists(select 1 from ${hrAssignment} a where a.company_id=${ctx.companyId} and a.person_id=json_extract(t.value,'$.personId') and a.site_id=json_extract(t.value,'$.siteId') and a.foreman_user_id=${ctx.userId} and a.start_on<=json_extract(t.value,'$.date') and (a.end_on is null or a.end_on>=json_extract(t.value,'$.date')))` : sql``})`;
}
export function evaluationReadCondition(ctx: HrContext) {
  const reviewer = ctx.permissions.includes('work_limits.review');
  return and(
    eq(evaluations.companyId, ctx.companyId),
    reviewer
      ? sql`1`
      : ctx.permissions.includes('time.write')
        ? eq(evaluations.actorId, ctx.userId)
        : sql`0`,
    targetScopeCondition(ctx, sql`${evaluations.targetsJson}`)
  )!;
}
export async function readableEvaluation(ctx: HrContext, evaluationId: string) {
  await current(ctx);
  const [e] = await db()
    .select()
    .from(evaluations)
    .where(
      and(
        evaluationReadCondition(ctx),
        eq(evaluations.id, id.parse(evaluationId))
      )
    );
  if (!e) throw new HrError('Work-limit evaluation not found.', 404);
  return e;
}
export async function readableException(ctx: HrContext, exceptionId: string) {
  await current(ctx);
  const [p] = await db()
    .select({ exception: exceptions, evaluation: evaluations })
    .from(exceptions)
    .innerJoin(evaluations, eq(evaluations.id, exceptions.evaluationId))
    .where(
      and(
        eq(exceptions.id, id.parse(exceptionId)),
        eq(exceptions.companyId, ctx.companyId),
        evaluationReadCondition(ctx)
      )
    );
  if (!p) throw new HrError('Work-limit exception not found.', 404);
  return p;
}
export async function receiptAccess(
  ctx: HrContext,
  action: string,
  resultId: string
) {
  await current(ctx);
  if (action.startsWith('policy.')) assertPermission(ctx, 'work_limits.manage');
  else if (action.startsWith('evaluation.'))
    await readableEvaluation(ctx, resultId);
  else if (action.startsWith('exception.'))
    await readableException(ctx, resultId);
  else throw new HrError('Work-limit receipt not found.', 404);
}
