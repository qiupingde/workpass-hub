import { createHash } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany, hrMembership } from '@/config/db/hr-core-schema';
import { hrWorkLimitPolicy } from '@/config/db/hr-work-limit-schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkLimitAuthorization,
  WorkLimitOperation,
  WorkLimitPolicy,
  WorkLimitTimeSnapshot,
} from '@/config/hr/work-limits';

import { HrError } from '../core';
import { companyGuard, current } from '../leave-management/shared';
import { stable } from '../operations/write';
import { parseWorkLimitPolicy } from './math';

export { current };
export const id = z.string().min(1).max(100),
  version = z.number().int().positive(),
  key = z.string().min(8).max(120),
  reason = z.string().trim().min(1).max(1000);
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const authorizationSchema = z
  .object({ evaluationId: id, exceptionId: id })
  .strict();
export const operationSchema = z
  .object({
    action: z.enum([
      'time.save',
      'time.submit',
      'time.approve',
      'batch.unit.save',
      'batch.unit.submit',
      'attendance.drafts.create',
    ]),
    data: z.record(z.string(), z.unknown()),
  })
  .strict();
export const LIMIT_EXCEEDED =
  'Company work limits would be exceeded. Review the limits or request an exception.';
export const LIMIT_CHANGED =
  'Work-limit policy, input or source changed. Create a new evaluation.';
export class WorkLimitError extends HrError {
  constructor(
    public reasonCode: 'work_limit_exceeded' | 'work_limit_source_changed'
  ) {
    super(
      reasonCode === 'work_limit_exceeded' ? LIMIT_EXCEEDED : LIMIT_CHANGED,
      409
    );
  }
}
export type PolicyRow = typeof hrWorkLimitPolicy.$inferSelect;
export interface WorkLimitChange {
  before?: (WorkLimitTimeSnapshot & { siteId: string; version: number }) | null;
  after?: (WorkLimitTimeSnapshot & { siteId: string; version?: number }) | null;
}
export const hash = (value: unknown) =>
  createHash('sha256').update(stable(value)).digest('hex');
export function cleanOperation(
  operation: WorkLimitOperation
): WorkLimitOperation {
  const {
    idempotencyKey: _key,
    workLimitAuthorization: _authorization,
    ...data
  } = operation.data;
  return { action: operation.action, data: JSON.parse(JSON.stringify(data)) };
}
export function readAuthorization(
  raw: unknown
): WorkLimitAuthorization | undefined {
  return raw === undefined ? undefined : authorizationSchema.parse(raw);
}
export const policyDto = (p: PolicyRow): WorkLimitPolicy => ({
  id: p.id,
  revision: p.revision,
  version: p.version,
  name: p.name,
  status: p.status as 'draft' | 'published',
  isCurrent: p.isCurrent === 1,
  definition: parseWorkLimitPolicy(JSON.parse(p.definitionJson)),
  createdAt: p.createdAt,
  publishedAt: p.publishedAt,
});
export async function currentPolicy(ctx: HrContext) {
  const [p]: PolicyRow[] = await db()
    .select()
    .from(hrWorkLimitPolicy)
    .where(
      and(
        eq(hrWorkLimitPolicy.companyId, ctx.companyId),
        eq(hrWorkLimitPolicy.isCurrent, 1)
      )
    );
  return p ?? null;
}
export async function companyTimezone(ctx: HrContext) {
  const [c] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (!c) throw new HrError('Company access denied', 403);
  return c.timezone;
}
export const limitGuard = (
  ctx: HrContext,
  require: SQL,
  message = LIMIT_CHANGED,
  column = 'uen'
) => companyGuard(ctx, require, message, column);
export function policyCondition(ctx: HrContext, p: PolicyRow | null) {
  return p
    ? sql`exists(select 1 from ${hrWorkLimitPolicy} where ${hrWorkLimitPolicy.companyId}=${ctx.companyId} and ${hrWorkLimitPolicy.id}=${p.id} and ${hrWorkLimitPolicy.version}=${p.version} and ${hrWorkLimitPolicy.isCurrent}=1)`
    : sql`not exists(select 1 from ${hrWorkLimitPolicy} where ${hrWorkLimitPolicy.companyId}=${ctx.companyId} and ${hrWorkLimitPolicy.isCurrent}=1)`;
}
export function originalPermission(action: WorkLimitOperation['action']) {
  return action === 'time.approve' ? 'time.approve' : 'time.write';
}
export function reviewerCondition(
  ctx: HrContext,
  userId: string,
  persons: string[]
) {
  return sql`exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.userId}=${userId} and ${hrMembership.active}=1 and ${hrMembership.role} in ('admin','hr') and (${hrMembership.personId} is null or ${hrMembership.personId} not in(select value from json_each(${JSON.stringify(persons)}))))`;
}
