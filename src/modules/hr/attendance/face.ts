import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { db } from '@/core/db';
import { hrSite } from '@/config/db/hr-core-schema';
import { hrFacePunch, hrFaceSession } from '@/config/db/hr-face-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import type { verificationResult } from '../face/provider';
import { currentClock, prepareAttendanceEvents } from './events';
import { company, dateAt, eventInput } from './shared';

export async function prepareFaceAttendance(
  ctx: HrContext,
  session: typeof hrFaceSession.$inferSelect,
  result: z.infer<typeof verificationResult>,
  evidence: unknown
) {
  if (!session.siteId) throw new HrError('Choose an attendance site.');
  const input = eventInput.parse({
      ...(evidence as Record<string, unknown>),
      kind: session.purpose,
      siteId: session.siteId,
    }),
    punchId = getUuid();
  const plan = await prepareAttendanceEvents(ctx, [input], 'face_verified', {
    sessionId: session.id,
    livenessStatus: result.liveness.status,
    modelVersion: result.modelVersion,
    score: result.score,
    legacyPunchId: punchId,
  });
  const c = await company(ctx);
  const [site] = await db()
    .select({ name: hrSite.name })
    .from(hrSite)
    .where(
      and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, session.siteId))
    );
  const receipt = plan.receipts[0],
    old = await currentClock(ctx),
    applied = receipt.disposition === 'accepted';
  const open = applied
    ? session.purpose === 'clock_out'
      ? null
      : {
          id: plan.clockId!,
          version: old ? old.version + 1 : 1,
          clientSessionId: input.clientSessionId,
          siteId: session.siteId,
          siteName: site?.name ?? old?.siteName ?? '',
          startedAt: receipt.receivedAt,
          businessDate: dateAt(receipt.receivedAt, c.timezone),
          timezone: c.timezone,
          breakState: 'working' as const,
          breakStartedAt: null,
          canClockOut: true,
          canStartBreak: true,
          canEndBreak: false,
        }
    : old;
  return {
    output: {
      punch: applied
        ? {
            id: punchId,
            action: session.purpose,
            occurredAt: receipt.receivedAt,
            siteId: session.siteId,
            clockSessionId: plan.clockId,
          }
        : null,
      clock: { openSession: open },
      timesheetDraftIds: [] as string[],
      requiresTimeReview: true,
      attendance: { receipt, openClock: open },
    },
    steps: (q: any) => [
      ...plan.steps(q),
      applied &&
        q.insert(hrFacePunch).values({
          id: punchId,
          companyId: ctx.companyId,
          personId: session.personId,
          userId: ctx.userId,
          siteId: session.siteId!,
          clockSessionId: plan.clockId!,
          verificationSessionId: session.id,
          action: session.purpose,
          occurredAt: receipt.receivedAt,
          score: result.score,
          livenessStatus: result.liveness.status,
          modelVersion: result.modelVersion,
        }),
    ],
  };
}
