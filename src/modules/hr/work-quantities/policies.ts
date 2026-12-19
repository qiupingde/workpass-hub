import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantityPolicy,
  WorkQuantityPolicyKind,
  WorkQuantityPolicyTestResult,
} from '@/config/hr/work-quantities';
import { getUuid } from '@/lib/hash';

import {
  evaluatePolicyExamples,
  parseAdjustmentDefinition,
  parseAllowanceDefinition,
  validatePolicyExamples,
} from './math';
import { persist, previous } from './persistence';
import {
  current,
  date,
  HrError,
  id,
  key,
  manager,
  paging,
  policyRow,
  policyTable,
  quantityGuard,
  reason,
  version,
  type PolicyRow,
} from './shared';

type Definition =
  | WorkQuantityAdjustmentDefinition
  | WorkQuantityAllowanceDefinition;
const changed = 'Quantity policy changed. Refresh before saving or publishing.';
const identity = z.object({ id, version, idempotencyKey: key });
export function parseDefinition(
  kind: WorkQuantityPolicyKind,
  raw: unknown,
  forPublish = false
): Definition {
  try {
    const parsed =
      kind === 'adjustment'
        ? parseAdjustmentDefinition(raw, { forPublish })
        : parseAllowanceDefinition(raw, { forPublish });
    date.parse(parsed.effectiveFrom);
    if (parsed.effectiveUntil) date.parse(parsed.effectiveUntil);
    return parsed;
  } catch (e) {
    if (e instanceof z.ZodError) throw e;
    if (e instanceof RangeError) throw new HrError(e.message, 400);
    throw e;
  }
}
export function policyDto(
  row: PolicyRow,
  latestPublishedId?: string | null
): WorkQuantityPolicy<Definition> {
  return {
    id: row.id,
    key: row.policyKey,
    revision: row.revision,
    version: row.version,
    status: row.status as 'draft' | 'published',
    retiredAt: row.retiredAt,
    deactivatedFrom: row.deactivatedFrom,
    definition: JSON.parse(row.definitionJson),
    createdAt: row.createdAt,
    publishedAt: row.publishedAt,
    ...(latestPublishedId !== undefined ? { latestPublishedId } : {}),
  };
}
async function latest(
  ctx: HrContext,
  kind: WorkQuantityPolicyKind,
  chain: string
) {
  const table = policyTable(kind),
    [row] = await db()
      .select()
      .from(table)
      .where(
        and(
          eq(table.companyId, ctx.companyId),
          eq(table.policyKey, chain),
          eq(table.status, 'published')
        )
      )
      .orderBy(desc(table.revision))
      .limit(1);
  return row as PolicyRow | undefined;
}
const claim = (
  ctx: HrContext,
  kind: WorkQuantityPolicyKind,
  row: PolicyRow
) => {
  const t = policyTable(kind);
  return quantityGuard(
    ctx,
    sql`exists(select 1 from ${t} where ${t.companyId}=${ctx.companyId} and ${t.id}=${row.id} and ${t.version}=${row.version} and ${t.status}=${row.status})`,
    changed
  );
};
export async function policyDetail(
  ctx: HrContext,
  kind: WorkQuantityPolicyKind,
  value: unknown
) {
  await manager(ctx);
  const row = await policyRow(ctx, kind, value),
    l = await latest(ctx, kind, row.policyKey);
  await current(ctx);
  return policyDto(row, l?.id ?? null);
}
export async function policyList(
  ctx: HrContext,
  kind: WorkQuantityPolicyKind,
  raw: Record<string, unknown>
) {
  await manager(ctx);
  const p = paging.parse(raw),
    t = policyTable(kind),
    status = raw.status
      ? z.enum(['draft', 'published']).parse(raw.status)
      : undefined;
  const where = and(
    eq(t.companyId, ctx.companyId),
    status ? eq(t.status, status) : undefined
  );
  const [rows, totals] = await Promise.all([
    db()
      .select({
        row: t,
        latestPublishedId: sql<
          string | null
        >`(select p.id from ${t} p where p.company_id=${ctx.companyId} and p.policy_key=${t.policyKey} and p.status='published' order by p.revision desc limit 1)`,
      })
      .from(t)
      .where(where)
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(t)
      .where(where),
  ]);
  await current(ctx);
  return {
    ...p,
    total: Number(totals[0].total),
    items: rows.map((r: { row: PolicyRow; latestPublishedId: string | null }) =>
      policyDto(r.row, r.latestPublishedId)
    ),
  };
}
export async function policyTest(
  ctx: HrContext,
  raw: unknown
): Promise<WorkQuantityPolicyTestResult> {
  await manager(ctx);
  const data = z
      .object({
        kind: z.enum(['adjustment', 'allowance']),
        definition: z.unknown(),
      })
      .strict()
      .parse(raw),
    def = parseDefinition(data.kind, data.definition),
    examples = evaluatePolicyExamples(data.kind, def),
    issues = examples.flatMap((e) => e.issues);
  if (!examples.length)
    issues.push({
      code: 'quantity_examples_required',
      date: null,
      policyId: null,
    });
  await current(ctx);
  return {
    valid: examples.length > 0 && issues.length === 0,
    issues,
    examples,
  };
}
export async function policyCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  const kind: WorkQuantityPolicyKind = action.startsWith('adjustmentPolicy.')
      ? 'adjustment'
      : 'allowance',
    t = policyTable(kind),
    verb = action.split('.')[1];
  if (verb === 'save') {
    const parsed = z
        .object({
          id: id.optional(),
          version: version.optional(),
          definition: z.unknown(),
          idempotencyKey: key,
        })
        .strict()
        .refine(
          (v) => !!v.id === (v.version !== undefined),
          'Policy ID and version must be supplied together.'
        )
        .parse(raw),
      data = {
        ...parsed,
        definition: parseDefinition(kind, parsed.definition),
      },
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const old = data.id ? await policyRow(ctx, kind, data.id) : null;
    if (old && old.version !== data.version) throw new HrError(changed, 409);
    if (old && kind === 'allowance') {
      const prior = JSON.parse(
        old.definitionJson
      ) as WorkQuantityAllowanceDefinition;
      const next = data.definition as WorkQuantityAllowanceDefinition;
      if (
        prior.nameTranslations &&
        Object.keys(prior.nameTranslations).length &&
        next.nameTranslations === undefined
      )
        throw new HrError(
          'This allowance contains translated labels. Upgrade the editor before changing it.',
          409
        );
    }
    if (old && JSON.parse(old.definitionJson).code !== data.definition.code)
      throw new HrError(
        'A quantity policy code cannot change within its version chain.'
      );
    if (old?.status === 'draft')
      return persist(
        ctx,
        action,
        data,
        { id: old.id, version: old.version + 1 },
        (q) => [
          claim(ctx, kind, old),
          q
            .update(t)
            .set({
              definitionJson: JSON.stringify(data.definition),
              effectiveFrom: data.definition.effectiveFrom,
              effectiveUntil: data.definition.effectiveUntil,
              version: old.version + 1,
            })
            .where(and(eq(t.companyId, ctx.companyId), eq(t.id, old.id))),
        ]
      );
    const chain = old?.policyKey ?? getUuid(),
      [max] = await db()
        .select({ revision: sql<number>`coalesce(max(${t.revision}),0)` })
        .from(t)
        .where(and(eq(t.companyId, ctx.companyId), eq(t.policyKey, chain))),
      revision = Number(max.revision),
      newId = getUuid();
    const sameCode = sql`not exists(select 1 from ${t} where ${t.companyId}=${ctx.companyId} and json_extract(${t.definitionJson},'$.code')=${data.definition.code} and ${t.policyKey}<>${chain})`;
    return persist(ctx, action, data, { id: newId, version: 1 }, (q) => [
      old && claim(ctx, kind, old),
      quantityGuard(
        ctx,
        sameCode,
        'This quantity policy code already has a version chain.'
      ),
      quantityGuard(
        ctx,
        sql`(select coalesce(max(${t.revision}),0) from ${t} where ${t.companyId}=${ctx.companyId} and ${t.policyKey}=${chain})=${revision}`,
        changed
      ),
      q.insert(t).values({
        id: newId,
        companyId: ctx.companyId,
        policyKey: chain,
        revision: revision + 1,
        version: 1,
        status: 'draft',
        definitionJson: JSON.stringify(data.definition),
        effectiveFrom: data.definition.effectiveFrom,
        effectiveUntil: data.definition.effectiveUntil,
        createdBy: ctx.userId,
        createdAt: Date.now(),
      }),
    ]);
  }
  if (verb === 'publish') {
    const data = identity
        .extend({ expectedLatestPublishedId: id.nullable() })
        .strict()
        .parse(raw),
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const row = await policyRow(ctx, kind, data.id),
      l = await latest(ctx, kind, row.policyKey);
    if (
      row.version !== data.version ||
      row.status !== 'draft' ||
      (l?.id ?? null) !== data.expectedLatestPublishedId ||
      (l && l.revision >= row.revision)
    )
      throw new HrError(changed, 409);
    const def = parseDefinition(kind, JSON.parse(row.definitionJson), true);
    if (l && def.effectiveFrom < l.effectiveFrom)
      throw new HrError(
        'A new quantity policy version cannot take effect before its published predecessor.'
      );
    const issues = validatePolicyExamples(kind, def);
    if (issues.length)
      throw new HrError(
        'Quantity policy examples do not match the configured formula.'
      );
    return persist(
      ctx,
      action,
      data,
      { id: row.id, version: row.version + 1 },
      (q) => [
        claim(ctx, kind, row),
        quantityGuard(
          ctx,
          sql`coalesce((select p.id from ${t} p where p.company_id=${ctx.companyId} and p.policy_key=${row.policyKey} and p.status='published' order by p.revision desc limit 1),'')=${data.expectedLatestPublishedId ?? ''}`,
          changed
        ),
        q
          .update(t)
          .set({
            status: 'published',
            version: row.version + 1,
            publishedBy: ctx.userId,
            publishedAt: Date.now(),
          })
          .where(and(eq(t.companyId, ctx.companyId), eq(t.id, row.id))),
      ]
    );
  }
  if (verb === 'deactivate') {
    const data = identity
        .extend({ effectiveOn: date, reason })
        .strict()
        .parse(raw),
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const row = await policyRow(ctx, kind, data.id);
    if (
      row.version !== data.version ||
      row.status !== 'published' ||
      row.deactivatedFrom
    )
      throw new HrError(changed, 409);
    if (data.effectiveOn < row.effectiveFrom)
      throw new HrError(
        'Deactivation cannot precede the quantity policy effective date.'
      );
    return persist(
      ctx,
      action,
      data,
      { id: row.id, version: row.version + 1 },
      (q) => [
        claim(ctx, kind, row),
        q
          .update(t)
          .set({
            deactivatedFrom: data.effectiveOn,
            retiredAt: Date.now(),
            version: row.version + 1,
          })
          .where(and(eq(t.companyId, ctx.companyId), eq(t.id, row.id))),
      ]
    );
  }
  throw new HrError('Unknown quantity policy action.');
}
