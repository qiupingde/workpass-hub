import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAttendanceFence as fences } from '@/config/db/hr-attendance-schema';
import { hrAuditLog, hrSite } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { AttendanceFence, AttendancePage } from '@/config/hr/attendance';
import { ATTENDANCE_FENCE_LIMITS, SINGAPORE_BOUNDS } from '@/config/hr/geo';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import {
  companyGuard,
  current,
  idempotencyKey,
  identifier,
  previous,
  version,
} from '../leave-management/shared';
import { stable } from '../operations/write';

const singaporeOnly = 'Fence location must be inside Singapore.';
/** Shape of a stored definition. Older rows may predate the Singapore policy. */
const storedFenceDefinition = z
  .object({
    siteId: identifier,
    name: z.string().trim().min(1).max(100),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusMeters: z.number().positive().max(40_100_000),
    maxAccuracyMeters: z.number().min(0).max(40_100_000),
    maxLocationAgeSeconds: z.number().int().min(0).max(86400),
    maxFutureSkewSeconds: z.number().int().min(0).max(86400),
    mode: z.enum(['advisory', 'required']),
  })
  .strict();
const { radiusMeters: radius, maxAccuracyMeters: accuracy } =
  ATTENDANCE_FENCE_LIMITS;
/** Definitions accepted for save and publish: Singapore centre, sane tolerances. */
export const attendanceFenceDefinition = storedFenceDefinition
  .extend({
    latitude: z
      .number()
      .min(SINGAPORE_BOUNDS.south, singaporeOnly)
      .max(SINGAPORE_BOUNDS.north, singaporeOnly),
    longitude: z
      .number()
      .min(SINGAPORE_BOUNDS.west, singaporeOnly)
      .max(SINGAPORE_BOUNDS.east, singaporeOnly),
    radiusMeters: z.number().min(radius.min).max(radius.max),
    maxAccuracyMeters: z.number().min(accuracy.min).max(accuracy.max),
  })
  .strict();
const changed = 'Attendance fence changed. Refresh and try again.';
const guard = (ctx: HrContext, condition: SQL) =>
  companyGuard(ctx, condition, changed);
const claim = (ctx: HrContext, id: string, v: number, extra: SQL = sql`1`) =>
  guard(
    ctx,
    sql`exists(select 1 from ${fences} where ${fences.companyId}=${ctx.companyId} and ${fences.id}=${id} and ${fences.version}=${v} and ${extra})`
  );
type FenceRow = typeof fences.$inferSelect;
export const attendanceFenceDto = (row: FenceRow): AttendanceFence => ({
  id: row.id,
  key: row.key,
  revision: row.revision,
  version: row.version,
  status: row.status as AttendanceFence['status'],
  isCurrent: row.isCurrent,
  definition: storedFenceDefinition.parse(JSON.parse(row.definitionJson)),
});
async function manager(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'attendance.manage');
}
async function site(ctx: HrContext, id: string) {
  const [row] = await db()
    .select()
    .from(hrSite)
    .where(and(eq(hrSite.id, id), eq(hrSite.companyId, ctx.companyId)))
    .limit(1);
  if (!row) throw new HrError('Record not found in this company', 404);
  return row;
}
async function scoped(ctx: HrContext, id: string): Promise<FenceRow> {
  const [row] = await db()
    .select()
    .from(fences)
    .where(and(eq(fences.id, id), eq(fences.companyId, ctx.companyId)))
    .limit(1);
  if (!row) throw new HrError('Record not found in this company', 404);
  return row;
}

export async function attendanceFences(
  ctx: HrContext,
  rawQuery: Record<string, unknown>
): Promise<AttendancePage<AttendanceFence>> {
  await manager(ctx);
  const query = z
    .object({
      siteId: identifier.optional(),
      status: z.enum(['draft', 'published']).optional(),
      page: z.coerce.number().int().min(1).max(100000).default(1),
      pageSize: z.coerce.number().int().min(1).max(50).default(20),
    })
    .parse(rawQuery);
  if (query.siteId) await site(ctx, query.siteId);
  const where = and(
    eq(fences.companyId, ctx.companyId),
    query.siteId ? eq(fences.siteId, query.siteId) : undefined,
    query.status ? eq(fences.status, query.status) : undefined
  );
  const [rows, counts] = await Promise.all([
    db()
      .select()
      .from(fences)
      .where(where)
      .orderBy(desc(fences.createdAt), desc(fences.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(fences)
      .where(where),
  ]);
  await manager(ctx);
  return {
    items: rows.map(attendanceFenceDto),
    total: Number(counts[0]?.total ?? 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Internal lookup: callers authorize the person's date/site before exposing this. */
export async function currentAttendanceFence(
  ctx: HrContext,
  siteId: string
): Promise<AttendanceFence | null> {
  await current(ctx);
  await site(ctx, identifier.parse(siteId));
  const [row] = await db()
    .select()
    .from(fences)
    .where(
      and(
        eq(fences.companyId, ctx.companyId),
        eq(fences.siteId, siteId),
        eq(fences.isCurrent, true),
        eq(fences.status, 'published')
      )
    )
    .limit(1);
  await current(ctx);
  return row ? attendanceFenceDto(row) : null;
}

async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: { id: string },
  build: (q: any) => AtomicStep[],
  audit: Record<string, unknown>
) {
  const fullAction = 'attendance.' + action;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: String(data.idempotencyKey),
        action: fullAction,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'attendance_fence',
          entityId: result.id,
          action: fullAction,
          sensitivity: 'attendance',
          after: audit,
        })
      ),
    ]);
  } catch (error) {
    await manager(ctx);
    const replay = await previous(ctx, fullAction, data);
    if (replay) return replay;
    throw error;
  }
  await manager(ctx);
  return result;
}

export async function attendanceFenceCommand(
  ctx: HrContext,
  action: 'fence.save' | 'fence.publish',
  raw: unknown
): Promise<{ id: string }> {
  await manager(ctx);
  if (action === 'fence.save') {
    const data = z
      .object({
        id: identifier.optional(),
        version: version.optional(),
        definition: attendanceFenceDefinition,
        idempotencyKey,
      })
      .strict()
      .parse(raw);
    const prior = await previous(ctx, 'attendance.' + action, data);
    if (prior) return prior;
    const old = data.id ? await scoped(ctx, data.id) : undefined;
    if (
      (old &&
        (old.version !== data.version ||
          old.siteId !== data.definition.siteId)) ||
      (!old && data.version !== undefined)
    )
      throw new HrError(changed, 409);
    await site(ctx, data.definition.siteId);
    const [max] = old
      ? await db()
          .select({ value: sql<number>`max(${fences.revision})` })
          .from(fences)
          .where(
            and(eq(fences.companyId, ctx.companyId), eq(fences.key, old.key))
          )
      : [{ value: 0 }];
    const id = old?.status === 'draft' ? old.id : getUuid(),
      key = old?.key ?? getUuid(),
      revision = old?.status === 'draft' ? old.revision : Number(max.value) + 1,
      now = Date.now();
    return persist(
      ctx,
      action,
      data,
      { id },
      (q) => [
        guard(
          ctx,
          sql`exists(select 1 from ${hrSite} where ${hrSite.companyId}=${ctx.companyId} and ${hrSite.id}=${data.definition.siteId})`
        ),
        old
          ? claim(ctx, old.id, data.version!)
          : guard(
              ctx,
              sql`not exists(select 1 from ${fences} where ${fences.companyId}=${ctx.companyId} and ${fences.siteId}=${data.definition.siteId})`
            ),
        old?.status === 'published'
          ? guard(
              ctx,
              sql`(select max(${fences.revision}) from ${fences} where ${fences.companyId}=${ctx.companyId} and ${fences.key}=${key})=${max.value}`
            )
          : false,
        old?.status === 'draft'
          ? q
              .update(fences)
              .set({
                definitionJson: JSON.stringify(data.definition),
                version: old.version + 1,
                updatedAt: now,
              })
              .where(eq(fences.id, id))
          : q.insert(fences).values({
              id,
              companyId: ctx.companyId,
              siteId: data.definition.siteId,
              key,
              revision,
              status: 'draft',
              isCurrent: false,
              definitionJson: JSON.stringify(data.definition),
              createdBy: ctx.userId,
              createdAt: now,
              updatedAt: now,
            }),
      ],
      {
        siteId: data.definition.siteId,
        revision,
        status: 'draft',
        copiedFrom: old?.status === 'published' ? old.id : null,
      }
    );
  }
  if (action !== 'fence.publish')
    throw new HrError('Unknown attendance fence action.');
  const data = z
    .object({ id: identifier, version, idempotencyKey })
    .strict()
    .parse(raw);
  const prior = await previous(ctx, 'attendance.' + action, data);
  if (prior) return prior;
  const old = await scoped(ctx, data.id);
  attendanceFenceDefinition.parse(JSON.parse(old.definitionJson));
  if (old.status !== 'draft' || old.version !== data.version)
    throw new HrError(changed, 409);
  await site(ctx, old.siteId);
  const [active] = await db()
    .select()
    .from(fences)
    .where(
      and(
        eq(fences.companyId, ctx.companyId),
        eq(fences.siteId, old.siteId),
        eq(fences.isCurrent, true)
      )
    );
  if (active && active.revision >= old.revision)
    throw new HrError('A newer attendance fence is already published.', 409);
  return persist(
    ctx,
    action,
    data,
    { id: old.id },
    (q) => [
      claim(ctx, old.id, data.version, eq(fences.status, 'draft')),
      guard(
        ctx,
        sql`exists(select 1 from ${hrSite} where ${hrSite.companyId}=${ctx.companyId} and ${hrSite.id}=${old.siteId})`
      ),
      guard(
        ctx,
        active
          ? sql`exists(select 1 from ${fences} where ${fences.id}=${active.id} and ${fences.companyId}=${ctx.companyId} and ${fences.isCurrent}=1 and ${fences.version}=${active.version})`
          : sql`not exists(select 1 from ${fences} where ${fences.companyId}=${ctx.companyId} and ${fences.siteId}=${old.siteId} and ${fences.isCurrent}=1)`
      ),
      q
        .update(fences)
        .set({ isCurrent: false })
        .where(
          and(
            eq(fences.companyId, ctx.companyId),
            eq(fences.siteId, old.siteId),
            eq(fences.isCurrent, true)
          )
        ),
      q
        .update(fences)
        .set({
          status: 'published',
          isCurrent: true,
          version: old.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(fences.id, old.id)),
    ],
    {
      siteId: old.siteId,
      revision: old.revision,
      status: 'published',
      replacesId: active?.id ?? null,
    }
  );
}
