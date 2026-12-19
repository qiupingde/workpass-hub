import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import { hrPayrollPolicy as table } from '@/config/db/hr-payroll-settlement-schema';
import type {
  PayrollSettlementMutationResult,
  PayrollSettlementPolicy,
} from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { persist, previous } from './persistence';
import {
  parsePayrollPolicy,
  payrollPolicyDefinition,
} from './policy-validation';
import {
  current,
  HrError,
  id,
  key,
  manager,
  paging,
  payrollGuard,
  personRow,
  version,
} from './shared';

export { parsePayrollPolicy } from './policy-validation';
export type PayrollPolicyRow = typeof table.$inferSelect;
const changed = 'Payroll policy changed. Refresh before saving or publishing.';
const result = (
  id: string,
  version: number
): PayrollSettlementMutationResult => ({
  entity: 'policy',
  id,
  version,
  payrollId: null,
  reopenedPayrollId: null,
});
const owner = (ctx: HrContext, personId: string) =>
  and(eq(table.companyId, ctx.companyId), eq(table.personId, personId))!;
async function rowFor(ctx: HrContext, value: unknown) {
  const [row] = await db()
    .select()
    .from(table)
    .where(
      and(eq(table.companyId, ctx.companyId), eq(table.id, id.parse(value)))
    );
  if (!row) throw new HrError('Payroll policy not found.', 404);
  return row;
}
async function latest(ctx: HrContext, personId: string) {
  const [row] = await db()
    .select()
    .from(table)
    .where(and(owner(ctx, personId), eq(table.status, 'published')))
    .orderBy(desc(table.revision))
    .limit(1);
  return row as PayrollPolicyRow | undefined;
}
const claim = (ctx: HrContext, row: PayrollPolicyRow) =>
  payrollGuard(
    ctx,
    sql`exists(select 1 from ${table} where ${table.companyId}=${ctx.companyId} and ${table.id}=${row.id} and ${table.version}=${row.version} and ${table.status}=${row.status})`,
    changed
  );
const latestClaim = (
  ctx: HrContext,
  personId: string,
  latestId: string | null
) =>
  payrollGuard(
    ctx,
    sql`coalesce((select ${table.id} from ${table} where ${table.companyId}=${ctx.companyId} and ${table.personId}=${personId} and ${table.status}='published' order by ${table.revision} desc limit 1),'')=${latestId ?? ''}`,
    changed
  );

export function policyDto(
  row: PayrollPolicyRow,
  latestPublishedId: string | null,
  personName = '',
  canWrite = false,
  latestRevision = 0
): PayrollSettlementPolicy {
  return {
    id: row.id,
    key: row.policyKey,
    personId: row.personId,
    personName,
    revision: row.revision,
    version: row.version,
    status: row.status as 'draft' | 'published',
    definition: parsePayrollPolicy(JSON.parse(row.definitionJson)),
    latestPublishedId,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    canEdit:
      canWrite && (row.status === 'draft' || row.id === latestPublishedId),
    canPublish:
      canWrite && row.status === 'draft' && row.revision > latestRevision,
  };
}
export async function readPolicy(ctx: HrContext, raw: { id?: unknown }) {
  await manager(ctx, 'finance.read');
  const row = await rowFor(ctx, raw.id),
    p = await personRow(ctx, row.personId),
    l = await latest(ctx, row.personId);
  await current(ctx);
  return policyDto(
    row,
    l?.id ?? null,
    p.fullName,
    ctx.permissions.includes('payroll.write'),
    l?.revision ?? 0
  );
}
export async function listPolicies(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  await manager(ctx, 'finance.read');
  const page = paging.parse(raw),
    personId = raw.personId ? id.parse(raw.personId) : undefined,
    status = raw.status
      ? z.enum(['draft', 'published']).parse(raw.status)
      : undefined,
    where = and(
      eq(table.companyId, ctx.companyId),
      personId ? eq(table.personId, personId) : undefined,
      status ? eq(table.status, status) : undefined
    );
  const [rows, counts] = await Promise.all([
    db()
      .select({
        row: table,
        personName: hrPerson.fullName,
        latestId: sql<
          string | null
        >`(select p.id from ${table} p where p.company_id=${ctx.companyId} and p.person_id=${table.personId} and p.status='published' order by p.revision desc limit 1)`,
        latestRevision: sql<
          number | null
        >`(select p.revision from ${table} p where p.company_id=${ctx.companyId} and p.person_id=${table.personId} and p.status='published' order by p.revision desc limit 1)`,
      })
      .from(table)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, table.personId),
          eq(hrPerson.companyId, table.companyId)
        )
      )
      .where(where)
      .orderBy(desc(table.createdAt), desc(table.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(table)
      .where(where),
  ]);
  await current(ctx);
  return {
    ...page,
    total: Number(counts[0].total),
    items: rows.map(
      (r: {
        row: PayrollPolicyRow;
        personName: string;
        latestId: string | null;
        latestRevision: number | null;
      }) =>
        policyDto(
          r.row,
          r.latestId,
          r.personName,
          ctx.permissions.includes('payroll.write'),
          r.latestRevision ?? 0
        )
    ),
  };
}

export async function policyCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'policy.test') {
    const data = z.object({ definition: z.unknown() }).strict().parse(raw);
    const parsed = payrollPolicyDefinition.safeParse(data.definition);
    await current(ctx);
    return {
      valid: parsed.success,
      issues: parsed.success
        ? []
        : parsed.error.issues.map((issue) => ({
            code: 'payroll_policy_invalid',
            severity: 'blocker' as const,
            date: null,
            sourceId: null,
            lineKey: issue.path.join('.') || null,
          })),
    };
  }
  if (action === 'policy.save') {
    const parsed = z
        .object({
          id: id.optional(),
          version: version.optional(),
          personId: id,
          definition: z.unknown(),
          idempotencyKey: key,
        })
        .strict()
        .refine(
          (v) => Boolean(v.id) === (v.version !== undefined),
          'Policy ID and version must be supplied together.'
        )
        .parse(raw),
      data = { ...parsed, definition: parsePayrollPolicy(parsed.definition) },
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const p = await personRow(ctx, data.personId),
      old = data.id ? await rowFor(ctx, data.id) : null,
      l = await latest(ctx, p.id);
    if (old && (old.personId !== p.id || old.version !== data.version))
      throw new HrError(changed, 409);
    if (old?.status === 'draft')
      return persist(
        ctx,
        action,
        data,
        result(old.id, old.version + 1),
        p.id,
        (q) => [
          claim(ctx, old),
          q
            .update(table)
            .set({
              definitionJson: JSON.stringify(data.definition),
              effectiveFrom: data.definition.effectiveFrom,
              effectiveUntil: data.definition.effectiveUntil,
              version: old.version + 1,
              updatedAt: Date.now(),
            })
            .where(
              and(eq(table.companyId, ctx.companyId), eq(table.id, old.id))
            ),
        ]
      );
    const [maximum] = await db()
        .select({ revision: sql<number>`coalesce(max(${table.revision}),0)` })
        .from(table)
        .where(owner(ctx, p.id)),
      maxRevision = Number(maximum.revision);
    if ((!old && maxRevision !== 0) || (old && old.id !== l?.id))
      throw new HrError(
        'Select the current published payroll policy or an existing draft for this employee.',
        409
      );
    const newId = getUuid(),
      chain = old?.policyKey ?? getUuid(),
      now = Date.now();
    return persist(ctx, action, data, result(newId, 1), p.id, (q) => [
      old && claim(ctx, old),
      latestClaim(ctx, p.id, l?.id ?? null),
      payrollGuard(
        ctx,
        sql`(select coalesce(max(${table.revision}),0) from ${table} where ${table.companyId}=${ctx.companyId} and ${table.personId}=${p.id})=${maxRevision}`,
        changed
      ),
      q.insert(table).values({
        id: newId,
        companyId: ctx.companyId,
        personId: p.id,
        policyKey: chain,
        revision: maxRevision + 1,
        version: 1,
        status: 'draft',
        effectiveFrom: data.definition.effectiveFrom,
        effectiveUntil: data.definition.effectiveUntil,
        definitionJson: JSON.stringify(data.definition),
        createdBy: ctx.userId,
        createdAt: now,
        updatedAt: now,
      }),
    ]);
  }
  if (action === 'policy.publish') {
    const data = z
        .object({
          id,
          version,
          expectedLatestPublishedId: id.nullable(),
          confirmedApplicable: z.literal(true),
          idempotencyKey: key,
        })
        .strict()
        .parse(raw),
      replay = await previous(ctx, action, data);
    if (replay) return replay;
    const row = await rowFor(ctx, data.id),
      l = await latest(ctx, row.personId),
      def = parsePayrollPolicy(JSON.parse(row.definitionJson));
    if (
      row.version !== data.version ||
      row.status !== 'draft' ||
      (l?.id ?? null) !== data.expectedLatestPublishedId ||
      (l && l.revision >= row.revision)
    )
      throw new HrError(changed, 409);
    if (l && def.effectiveFrom < l.effectiveFrom)
      throw new HrError(
        'A new payroll policy cannot take effect before its published predecessor.'
      );
    return persist(
      ctx,
      action,
      data,
      result(row.id, row.version + 1),
      row.personId,
      (q) => [
        claim(ctx, row),
        latestClaim(ctx, row.personId, data.expectedLatestPublishedId),
        q
          .update(table)
          .set({
            status: 'published',
            publishedAt: Date.now(),
            updatedAt: Date.now(),
            version: row.version + 1,
          })
          .where(and(eq(table.companyId, ctx.companyId), eq(table.id, row.id))),
      ]
    );
  }
  throw new HrError('Unknown payroll policy action.');
}
