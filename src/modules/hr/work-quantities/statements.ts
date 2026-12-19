import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { AtomicStep } from '@/core/db/atomic';
import {
  hrWorkQuantityClaim as claims,
  hrWorkQuantityLine as lines,
  hrWorkQuantityStatement as statements,
} from '@/config/db/hr-work-quantity-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission } from '../core';
import { statementRow } from './access';
import {
  assertClaims,
  CLAIMED,
  claimsCondition,
  quantityClaims,
} from './claims';
import { prepareQuantityPayrollProtection } from './payroll-protection';
import { persist, previous } from './persistence';
import { prepareQuantityPreview } from './preview';
import {
  CHANGED,
  date,
  hash,
  HrError,
  id,
  key,
  manager,
  periodInput,
  quantityGuard,
  reason,
  statementGuard,
  statementMode,
  version,
  type StatementRow,
} from './shared';

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/),
  identity = z.object({ id, version, reason, idempotencyKey: key }).strict();
function boundedJson(value: unknown) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, 'utf8') > 1900000)
    throw new HrError(
      'Quantity output is too large. Select a narrower period or fewer active policies.'
    );
  return text;
}
const payrollState = (row: StatementRow) => ({
  id: row.id,
  startOn: row.startOn,
  endOn: row.endOn,
  preview: JSON.parse(row.resultJson),
  scopes: JSON.parse(row.scopeJson),
});
function lineSteps(
  q: any,
  ctx: HrContext,
  statementId: string,
  p: Awaited<ReturnType<typeof prepareQuantityPreview>>
): AtomicStep[] {
  const values = [
    ...p.preview.adjustments.map((content) => ({
      kind: 'adjustment',
      date: content.businessDate,
      adjustmentPolicyId: content.policyId,
      allowancePolicyId: null,
      contentJson: JSON.stringify(content),
    })),
    ...p.preview.allowances.map((content) => ({
      kind: 'allowance',
      date: content.date,
      adjustmentPolicyId: null,
      allowancePolicyId: content.policyId,
      contentJson: JSON.stringify(content),
    })),
  ].map((v, lineIndex) => ({ id: getUuid(), lineIndex, ...v }));
  const steps: AtomicStep[] = [];
  for (let n = 0; n < values.length; n += 50)
    steps.push(
      q.insert(lines).select(
        q
          .select({
            id: sql`json_extract(value,'$.id')`,
            companyId: sql`${ctx.companyId}`,
            statementId: sql`${statementId}`,
            lineIndex: sql`json_extract(value,'$.lineIndex')`,
            kind: sql`json_extract(value,'$.kind')`,
            date: sql`json_extract(value,'$.date')`,
            adjustmentPolicyId: sql`json_extract(value,'$.adjustmentPolicyId')`,
            allowancePolicyId: sql`json_extract(value,'$.allowancePolicyId')`,
            contentJson: sql`json_extract(value,'$.contentJson')`,
          })
          .from(sql`json_each(${JSON.stringify(values.slice(n, n + 50))})`)
      )
    );
  return steps;
}
function claimSteps(
  q: any,
  ctx: HrContext,
  statementId: string,
  personId: string,
  values: ReturnType<typeof quantityClaims>
): AtomicStep[] {
  const at = Date.now(),
    steps: AtomicStep[] = [];
  for (let n = 0; n < values.length; n += 50) {
    const chunk = values.slice(n, n + 50).map((v) => ({
      id: getUuid(),
      key: v.key,
      sourceJson: JSON.stringify(v),
    }));
    steps.push(
      q.insert(claims).select(
        q
          .select({
            id: sql`json_extract(value,'$.id')`,
            companyId: sql`${ctx.companyId}`,
            personId: sql`${personId}`,
            statementId: sql`${statementId}`,
            claimKey: sql`json_extract(value,'$.key')`,
            active: sql`1`,
            sourceJson: sql`json_extract(value,'$.sourceJson')`,
            createdAt: sql`${at}`,
          })
          .from(sql`json_each(${JSON.stringify(chunk)})`)
      )
    );
  }
  return steps;
}
export async function statementCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'statement.create' || action === 'statement.replace') {
    const replacing = action === 'statement.replace';
    const data = replacing
      ? z
          .object({
            id,
            version,
            expectedFingerprint: fingerprint,
            idempotencyKey: key,
          })
          .strict()
          .parse(raw)
      : z
          .object({
            personId: id,
            startOn: date,
            endOn: date,
            mode: z.enum(['all', 'allowance_only']).optional(),
            expectedFingerprint: fingerprint,
            idempotencyKey: key,
          })
          .strict()
          .parse(raw);
    const replay = await previous(ctx, action, data);
    if (replay) return replay;
    let old: StatementRow | null = null;
    if ('id' in data) {
      old = await statementRow(ctx, data.id);
      if (old.version !== data.version || old.status !== 'confirmed')
        throw new HrError(CHANGED, 409);
    }
    const oldProtection = old
      ? await prepareQuantityPayrollProtection(ctx, old.personId, [
          payrollState(old),
        ])
      : null;
    const input = old
      ? {
          personId: old.personId,
          startOn: old.startOn,
          endOn: old.endOn,
          mode: statementMode(old),
        }
      : data;
    const p = await prepareQuantityPreview(
      ctx,
      periodInput.parse({
        personId: 'personId' in input ? input.personId : undefined,
        startOn: 'startOn' in input ? input.startOn : undefined,
        endOn: 'endOn' in input ? input.endOn : undefined,
        mode: 'mode' in input ? input.mode : undefined,
      })
    );
    if (p.preview.sourceFingerprint !== data.expectedFingerprint)
      throw new HrError(CHANGED, 409);
    if (!p.preview.canCreate)
      throw new HrError(
        'Resolve quantity blockers and configure applicable policies before creating a statement.'
      );
    const statementId = getUuid(),
      now = Date.now(),
      resultJson = boundedJson(p.preview),
      sourceJson = p.sourceJson,
      scopeJson = p.scopeJson;
    return persist(
      ctx,
      action,
      data,
      { id: statementId, version: 1 },
      (q) => [
        ...p.guards(),
        old && statementGuard(ctx, old),
        oldProtection,
        q.insert(statements).values({
          id: statementId,
          companyId: ctx.companyId,
          personId: p.person.id,
          startOn: p.input.startOn,
          endOn: p.input.endOn,
          version: 1,
          status: 'draft',
          sourceFingerprint: p.preview.sourceFingerprint,
          sourceJson,
          resultJson,
          scopeJson,
          replacesId: old?.id ?? null,
          createdBy: ctx.userId,
          createdAt: now,
          updatedAt: now,
        }),
        ...lineSteps(q, ctx, statementId, p),
      ],
      p.person.id
    );
  }
  const data = identity.parse(raw),
    replay = await previous(ctx, action, data);
  if (replay) return replay;
  const row = await statementRow(ctx, data.id);
  if (row.version !== data.version) throw new HrError(CHANGED, 409);
  if (action === 'statement.confirm') {
    assertPermission(ctx, 'work_quantities.confirm');
    if (ctx.personId === row.personId)
      throw new HrError('You cannot confirm your own quantity statement.', 403);
    if (row.status !== 'draft') throw new HrError(CHANGED, 409);
    const p = await prepareQuantityPreview(ctx, {
      personId: row.personId,
      startOn: row.startOn,
      endOn: row.endOn,
      mode: statementMode(row),
    });
    if (
      p.preview.sourceFingerprint !== row.sourceFingerprint ||
      !p.preview.canCreate
    )
      throw new HrError(CHANGED, 409);
    const stored = JSON.parse(row.sourceJson),
      values = quantityClaims(p);
    if (hash(values) !== stored.claimFingerprint)
      throw new HrError(CHANGED, 409);
    const old = row.replacesId ? await statementRow(ctx, row.replacesId) : null;
    if (
      old &&
      (old.status !== 'confirmed' ||
        old.personId !== row.personId ||
        old.startOn !== row.startOn ||
        old.endOn !== row.endOn)
    )
      throw new HrError(CHANGED, 409);
    await assertClaims(ctx, row.personId, values, old?.id ?? null);
    const protectedStep = await prepareQuantityPayrollProtection(
        ctx,
        row.personId,
        [
          {
            id: row.id,
            startOn: row.startOn,
            endOn: row.endOn,
            preview: p.preview,
            scopes: p.fullScopes,
          },
          ...(old ? [payrollState(old)] : []),
        ]
      ),
      now = Date.now();
    return persist(
      ctx,
      action,
      data,
      { id: row.id, version: row.version + 1 },
      (q) => [
        statementGuard(ctx, row),
        ...p.guards(),
        protectedStep,
        old && statementGuard(ctx, old),
        quantityGuard(
          ctx,
          claimsCondition(ctx, row.personId, values, old?.id ?? null),
          CLAIMED
        ),
        old &&
          q
            .update(claims)
            .set({ active: 0 })
            .where(
              and(
                eq(claims.companyId, ctx.companyId),
                eq(claims.statementId, old.id),
                eq(claims.active, 1)
              )
            ),
        old &&
          q
            .update(statements)
            .set({
              status: 'superseded',
              version: old.version + 1,
              replacedById: row.id,
              updatedAt: now,
            })
            .where(
              and(
                eq(statements.companyId, ctx.companyId),
                eq(statements.id, old.id)
              )
            ),
        ...claimSteps(q, ctx, row.id, row.personId, values),
        q
          .update(statements)
          .set({
            status: 'confirmed',
            version: row.version + 1,
            reason: data.reason,
            confirmedBy: ctx.userId,
            confirmedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(statements.companyId, ctx.companyId),
              eq(statements.id, row.id)
            )
          ),
      ],
      row.personId
    );
  }
  if (action === 'statement.cancel') {
    if (!['draft', 'confirmed'].includes(row.status))
      throw new HrError(CHANGED, 409);
    const protectedStep =
      row.status === 'confirmed'
        ? await prepareQuantityPayrollProtection(ctx, row.personId, [
            payrollState(row),
          ])
        : null;
    return persist(
      ctx,
      action,
      data,
      { id: row.id, version: row.version + 1 },
      (q) => [
        statementGuard(ctx, row),
        protectedStep,
        q
          .update(claims)
          .set({ active: 0 })
          .where(
            and(
              eq(claims.companyId, ctx.companyId),
              eq(claims.statementId, row.id),
              eq(claims.active, 1)
            )
          ),
        q
          .update(statements)
          .set({
            status: 'cancelled',
            version: row.version + 1,
            reason: data.reason,
            updatedAt: Date.now(),
          })
          .where(
            and(
              eq(statements.companyId, ctx.companyId),
              eq(statements.id, row.id)
            )
          ),
      ],
      row.personId
    );
  }
  throw new HrError('Unknown quantity statement action.');
}
