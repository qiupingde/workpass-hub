import { noticeSessionGuard } from '@/server/hr/notice-session';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrAttendanceFacePolicy } from '@/config/db/hr-attendance-schema';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import { stable } from '../operations/write';
import { companyGuard, current, idempotencyKey, previous } from './shared';

const dto = z.object({
  mode: z.enum(['automatic', 'review']),
  version: z.number().int().min(0),
});
export type FaceAttendancePolicy = z.infer<typeof dto>;

export async function facePolicySnapshot(
  ctx: HrContext
): Promise<FaceAttendancePolicy> {
  const [row] = await db()
    .select()
    .from(hrAttendanceFacePolicy)
    .where(eq(hrAttendanceFacePolicy.companyId, ctx.companyId))
    .limit(1);
  return row
    ? dto.parse({ mode: row.mode, version: row.version })
    : { mode: 'review', version: 0 };
}

export function facePolicyGuard(ctx: HrContext, policy: FaceAttendancePolicy) {
  return companyGuard(
    ctx,
    policy.version
      ? sql`exists(select 1 from ${hrAttendanceFacePolicy} where ${hrAttendanceFacePolicy.companyId}=${ctx.companyId} and ${hrAttendanceFacePolicy.version}=${policy.version} and ${hrAttendanceFacePolicy.mode}=${policy.mode})`
      : sql`not exists(select 1 from ${hrAttendanceFacePolicy} where ${hrAttendanceFacePolicy.companyId}=${ctx.companyId})`,
    'Face attendance policy changed. Refresh and try again.'
  );
}

export async function readFacePolicy(ctx: HrContext, sessionId?: string) {
  await current(ctx);
  assertPermission(ctx, 'attendance.sites.manage');
  const result = await facePolicySnapshot(ctx);
  await atomic(() => [
    permissionGuard(ctx),
    noticeSessionGuard(ctx, sessionId),
    facePolicyGuard(ctx, result),
  ]);
  return result;
}

export async function saveFacePolicy(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx);
  assertPermission(ctx, 'attendance.sites.manage');
  const input = dto
    .extend({
      idempotencyKey,
      confirmAutomaticRisk: z.boolean().optional(),
      automaticReason: z.string().trim().max(1000).optional(),
    })
    .strict()
    .parse(raw);
  const action = 'attendance.face-policy.save';
  const replay = await previous(ctx, action, input);
  if (replay) {
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
    ]);
    return dto.parse(replay);
  }
  // Preserve existing receipts, but require an explicit decision for new automatic changes.
  if (
    input.mode === 'automatic' &&
    (input.confirmAutomaticRisk !== true || !input.automaticReason)
  )
    throw new HrError(
      'Automatic face attendance requires risk confirmation and a reason.',
      400
    );
  const old = await facePolicySnapshot(ctx);
  if (old.version !== input.version)
    throw new HrError(
      'Face attendance policy changed. Refresh and try again.',
      409
    );
  const now = Date.now();
  const result: FaceAttendancePolicy = {
    mode: input.mode,
    version: old.version + 1,
  };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      facePolicyGuard(ctx, old),
      old.version
        ? q
            .update(hrAttendanceFacePolicy)
            .set({
              mode: result.mode,
              version: result.version,
              updatedBy: ctx.userId,
              updatedAt: now,
            })
            .where(eq(hrAttendanceFacePolicy.companyId, ctx.companyId))
        : q.insert(hrAttendanceFacePolicy).values({
            companyId: ctx.companyId,
            mode: result.mode,
            version: result.version,
            updatedBy: ctx.userId,
            createdAt: now,
            updatedAt: now,
          }),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: input.idempotencyKey,
        action,
        fingerprint: stable(input),
        resultJson: JSON.stringify(result),
        createdAt: now,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'attendance_face_policy',
          entityId: ctx.companyId,
          action,
          sensitivity: 'attendance',
          ...(input.mode === 'automatic'
            ? { reason: input.automaticReason }
            : {}),
          before: old,
          after: result,
        })
      ),
    ]);
  } catch (e) {
    await current(ctx);
    assertPermission(ctx, 'attendance.sites.manage');
    const prior = await previous(ctx, action, input);
    if (prior) {
      await atomic(() => [
        permissionGuard(ctx),
        noticeSessionGuard(ctx, sessionId),
      ]);
      return dto.parse(prior);
    }
    throw e;
  }
  return result;
}
