import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrWorkLimitPolicy as policies } from '@/config/db/hr-work-limit-schema';
import type { HrContext } from '@/config/hr/types';
import type { WorkLimitPage, WorkLimitPolicy } from '@/config/hr/work-limits';
import { getUuid } from '@/lib/hash';

import { assertPermission, HrError } from '../core';
import { parseWorkLimitPolicy, workLimitPolicySchema } from './math';
import { persist, previous } from './persistence';
import {
  current,
  currentPolicy,
  id,
  key,
  limitGuard,
  paging,
  policyCondition,
  policyDto,
  reason,
  version,
  type PolicyRow,
} from './shared';

const changed =
  'Work-limit policy changed. Refresh before saving or publishing.';
const identity = z.object({ id, version, idempotencyKey: key });
const saveInput = z
  .object({
    id: id.optional(),
    version: version.optional(),
    name: z.string().trim().min(1).max(120),
    definition: workLimitPolicySchema,
    idempotencyKey: key,
  })
  .strict()
  .refine((v) => !!v.id === (v.version !== undefined), {
    message: 'A policy ID and version must be supplied together',
  });
const publishInput = identity
  .extend({ expectedCurrentId: id.nullable() })
  .strict();
const deactivateInput = identity.extend({ reason }).strict();

async function manager(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'work_limits.manage');
}
async function load(ctx: HrContext, policyId: string): Promise<PolicyRow> {
  const [row] = await db()
    .select()
    .from(policies)
    .where(
      and(eq(policies.companyId, ctx.companyId), eq(policies.id, policyId))
    );
  if (!row) throw new HrError('Work-limit policy not found.', 404);
  return row;
}
const claim = (ctx: HrContext, row: PolicyRow) =>
  limitGuard(
    ctx,
    sql`exists(select 1 from ${policies} where ${policies.id}=${row.id} and ${policies.companyId}=${ctx.companyId} and ${policies.version}=${row.version} and ${policies.status}=${row.status} and ${policies.isCurrent}=${row.isCurrent})`,
    changed
  );

export async function listWorkLimitPolicies(
  ctx: HrContext,
  raw: unknown
): Promise<WorkLimitPage<WorkLimitPolicy>> {
  await manager(ctx);
  const p = paging.parse(raw),
    filter = eq(policies.companyId, ctx.companyId),
    [rows, totals] = await Promise.all([
      db()
        .select()
        .from(policies)
        .where(filter)
        .orderBy(desc(policies.revision))
        .limit(p.pageSize)
        .offset((p.page - 1) * p.pageSize),
      db()
        .select({ total: sql<number>`count(*)` })
        .from(policies)
        .where(filter),
    ]);
  return { ...p, total: Number(totals[0].total), items: rows.map(policyDto) };
}

export async function workLimitPolicyCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'policy.save') {
    const parsed = saveInput.parse(raw),
      data = { ...parsed, definition: parseWorkLimitPolicy(parsed.definition) },
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const old = data.id ? await load(ctx, data.id) : null;
    if (old && old.version !== data.version) throw new HrError(changed, 409);
    if (old?.status === 'draft') {
      return persist(
        ctx,
        action,
        data,
        { id: old.id, version: old.version + 1 },
        (q) => [
          claim(ctx, old),
          q
            .update(policies)
            .set({
              name: data.name,
              definitionJson: JSON.stringify(data.definition),
              version: old.version + 1,
            })
            .where(
              and(
                eq(policies.id, old.id),
                eq(policies.companyId, ctx.companyId)
              )
            ),
        ]
      );
    }
    const [maximum] = await db()
        .select({
          revision: sql<number>`coalesce(max(${policies.revision}),0)`,
        })
        .from(policies)
        .where(eq(policies.companyId, ctx.companyId)),
      maxRevision = Number(maximum.revision),
      policyId = getUuid();
    return persist(ctx, action, data, { id: policyId, version: 1 }, (q) => [
      old && claim(ctx, old),
      limitGuard(
        ctx,
        sql`(select coalesce(max(${policies.revision}),0) from ${policies} where ${policies.companyId}=${ctx.companyId})=${maxRevision}`,
        changed
      ),
      q.insert(policies).values({
        id: policyId,
        companyId: ctx.companyId,
        revision: maxRevision + 1,
        version: 1,
        name: data.name,
        status: 'draft',
        isCurrent: 0,
        definitionJson: JSON.stringify(data.definition),
        createdBy: ctx.userId,
        createdAt: Date.now(),
      }),
    ]);
  }
  if (action === 'policy.publish') {
    const data = publishInput.parse(raw),
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const row = await load(ctx, data.id),
      active = await currentPolicy(ctx);
    if (
      row.version !== data.version ||
      row.status !== 'draft' ||
      row.isCurrent ||
      (active?.id ?? null) !== data.expectedCurrentId
    )
      throw new HrError(changed, 409);
    // Validate the persisted draft again; publishing must never activate an invalid rule.
    parseWorkLimitPolicy(JSON.parse(row.definitionJson));
    return persist(
      ctx,
      action,
      data,
      { id: row.id, version: row.version + 1 },
      (q) => [
        claim(ctx, row),
        limitGuard(ctx, policyCondition(ctx, active), changed),
        active &&
          q
            .update(policies)
            .set({ isCurrent: 0, version: active.version + 1 })
            .where(
              and(
                eq(policies.id, active.id),
                eq(policies.companyId, ctx.companyId)
              )
            ),
        q
          .update(policies)
          .set({
            status: 'published',
            isCurrent: 1,
            version: row.version + 1,
            publishedBy: ctx.userId,
            publishedAt: Date.now(),
          })
          .where(
            and(eq(policies.id, row.id), eq(policies.companyId, ctx.companyId))
          ),
      ]
    );
  }
  if (action === 'policy.deactivate') {
    const data = deactivateInput.parse(raw),
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const row = await load(ctx, data.id);
    if (
      row.version !== data.version ||
      row.status !== 'published' ||
      row.isCurrent !== 1
    )
      throw new HrError(changed, 409);
    return persist(
      ctx,
      action,
      data,
      { id: row.id, version: row.version + 1 },
      (q) => [
        claim(ctx, row),
        q
          .update(policies)
          .set({ isCurrent: 0, version: row.version + 1 })
          .where(
            and(eq(policies.id, row.id), eq(policies.companyId, ctx.companyId))
          ),
      ]
    );
  }
  throw new HrError('Unknown work-limit policy action.');
}
