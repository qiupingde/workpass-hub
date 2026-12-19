import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrPersonalCalendarDayRevision as days,
  hrPersonalHolidayObservance as records,
} from '@/config/db/hr-holiday-observance-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { releaseObservanceElection } from './elections';
import { persist, previous } from './persistence';
import { prepareObservance, previewInput, record, rowGuard } from './preview';
import {
  CHANGED,
  date,
  HrError,
  id,
  key,
  manager,
  reason,
  version,
} from './shared';

function touchDays(
  ctx: HrContext,
  q: ReturnType<typeof db>,
  personId: string,
  dates: string[]
) {
  const now = Date.now();
  return [...new Set(dates)].map((day) =>
    q
      .insert(days)
      .values({
        companyId: ctx.companyId,
        personId,
        date: day,
        version: 1,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [days.companyId, days.personId, days.date],
        set: { version: sql`${days.version}+1`, updatedAt: now },
      })
  );
}
const saveInput = z
  .object({
    id: id.optional(),
    version: version.optional(),
    personId: id,
    occurrenceId: id,
    observedOn: date,
    replacesId: id.optional(),
    replacesVersion: version.optional(),
    applicabilityBasis: reason,
    managementReason: reason,
    employeeNote: z.string().trim().max(1000).default(''),
    idempotencyKey: key,
  })
  .strict();
export async function observanceCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'observance.preview')
    return (await prepareObservance(ctx, raw)).result;
  if (action === 'observance.cancelPreview') {
    const data = z.object({ id, version }).strict().parse(raw),
      old = await record(ctx, data.id);
    if (old.version !== data.version) throw new HrError(CHANGED, 409);
    return (await prepareObservance(ctx, {}, old)).result;
  }
  if (action === 'observance.save') {
    const data = saveInput.parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const old = data.id ? await record(ctx, data.id) : undefined;
    if (old && (old.status !== 'draft' || old.version !== data.version))
      throw new HrError(CHANGED, 409);
    if (
      old &&
      (old.personId !== data.personId ||
        old.occurrenceId !== data.occurrenceId ||
        (old.replacesId ?? undefined) !== data.replacesId)
    )
      throw new HrError(
        'A personal holiday draft cannot change its employee, occurrence or replacement identity.'
      );
    const input = previewInput.parse({
      personId: data.personId,
      occurrenceId: data.occurrenceId,
      observedOn: data.observedOn,
      ...(data.replacesId
        ? {
            replacesId: data.replacesId,
            replacesVersion: data.replacesVersion ?? old?.replacesVersion,
          }
        : {}),
    });
    const p = await prepareObservance(ctx, input, undefined, {
        includeRecords: false,
      }),
      now = Date.now(),
      targetId = old?.id ?? getUuid(),
      nextVersion = (old?.version ?? 0) + 1;
    const values = {
      companyId: ctx.companyId,
      personId: data.personId,
      occurrenceId: data.occurrenceId,
      originalOn: p.occurrence.originalOn,
      observedOn: data.observedOn,
      version: nextVersion,
      status: 'draft',
      replacesId: input.replacesId ?? null,
      replacesVersion: input.replacesVersion ?? null,
      occurrenceVersion: p.occurrence.version,
      calendarVersion: p.personal.calendar.version,
      componentKey: p.component,
      componentRuleSnapshotJson: JSON.stringify({
        occurrence: p.result.occurrence,
        key: p.component,
      }),
      applicabilityBasis: data.applicabilityBasis,
      managementReason: data.managementReason,
      employeeNote: data.employeeNote,
      updatedAt: now,
    };
    return persist(
      ctx,
      action,
      data,
      { id: targetId, version: nextVersion },
      data.personId,
      (q) => [
        ...p.personal.guards(),
        old ? rowGuard(ctx, old) : undefined,
        p.replacing ? rowGuard(ctx, p.replacing) : undefined,
        old
          ? q.update(records).set(values).where(eq(records.id, targetId))
          : q.insert(records).values({
              id: targetId,
              ...values,
              createdBy: ctx.userId,
              createdAt: now,
            }),
      ]
    );
  }
  if (action !== 'observance.confirm' && action !== 'observance.cancel')
    throw new HrError('Unknown personal holiday action.');
  const data = (
    action === 'observance.confirm'
      ? z
          .object({
            id,
            version,
            fingerprint: z.string().length(64),
            confirmation: z.literal(true),
            reason,
            idempotencyKey: key,
          })
          .strict()
      : z
          .object({
            id,
            version,
            fingerprint: z.string().length(64).optional(),
            reason,
            idempotencyKey: key,
          })
          .strict()
  ).parse(raw);
  const prior = await previous(ctx, action, data);
  if (prior) return prior;
  const old = await record(ctx, data.id),
    now = Date.now();
  if (old.version !== data.version) throw new HrError(CHANGED, 409);
  if (action === 'observance.cancel' && old.status === 'draft')
    return persist(
      ctx,
      action,
      data,
      { id: old.id, version: old.version + 1 },
      old.personId,
      (q) => [
        rowGuard(ctx, old),
        q
          .update(records)
          .set({
            status: 'cancelled',
            version: old.version + 1,
            cancelledBy: ctx.userId,
            cancelledAt: now,
            cancellationReason: data.reason,
            updatedAt: now,
          })
          .where(eq(records.id, old.id)),
      ]
    );
  if (old.status !== (action === 'observance.confirm' ? 'draft' : 'confirmed'))
    throw new HrError(
      'This personal holiday state cannot perform the requested action.',
      409
    );
  const p = await prepareObservance(
    ctx,
    {
      personId: old.personId,
      occurrenceId: old.occurrenceId,
      observedOn: old.observedOn,
      ...(old.replacesId
        ? { replacesId: old.replacesId, replacesVersion: old.replacesVersion }
        : {}),
    },
    action === 'observance.cancel' ? old : undefined,
    { includeRecords: false }
  );
  if (data.fingerprint !== p.result.sourceFingerprint)
    throw new HrError(CHANGED, 409);
  if (!p.result.canConfirm)
    throw new HrError(
      'Personal holiday dates have conflicts or adopted records. Resolve them before continuing.',
      409
    );
  return persist(
    ctx,
    action,
    data,
    { id: old.id, version: old.version + 1 },
    old.personId,
    (q) => [
      rowGuard(ctx, old),
      ...p.guards(),
      ...(action === 'observance.confirm'
        ? [
            p.replacing
              ? q
                  .update(records)
                  .set({
                    status: 'superseded',
                    replacedById: old.id,
                    version: p.replacing.version + 1,
                    updatedAt: now,
                  })
                  .where(eq(records.id, p.replacing.id))
              : undefined,
            q
              .update(records)
              .set({
                status: 'confirmed',
                version: old.version + 1,
                occurrenceVersion: p.occurrence.version,
                calendarVersion: p.personal.calendar.version,
                componentKey: p.component,
                componentRuleSnapshotJson: JSON.stringify({
                  occurrence: p.result.occurrence,
                  key: p.component,
                }),
                confirmedBy: ctx.userId,
                confirmedAt: now,
                updatedAt: now,
              })
              .where(eq(records.id, old.id)),
            ...p.election.write(q, 'observance', old.id),
          ]
        : [
            q
              .update(records)
              .set({
                status: 'cancelled',
                version: old.version + 1,
                cancelledBy: ctx.userId,
                cancelledAt: now,
                cancellationReason: data.reason,
                updatedAt: now,
              })
              .where(eq(records.id, old.id)),
            releaseObservanceElection(ctx, q, old.id),
          ]),
      ...touchDays(ctx, q, old.personId, p.dates),
    ]
  );
}
