import { noticeSessionGuard } from '@/server/hr/notice-session';

import { atomic } from '@/core/db/atomic';
import type { HrContext } from '@/config/hr/types';

import { permissionGuard } from '../core';

// Only the HTTP adapter binds a session verified by the authentication provider.
const sessions = new WeakMap<HrContext, string>();
export function withFaceHttpSession(
  ctx: HrContext,
  sessionId: string
): HrContext {
  const bound = { ...ctx };
  sessions.set(bound, sessionId);
  return bound;
}
export function faceHttpSessionGuard(ctx: HrContext) {
  const value = noticeSessionGuard(ctx, sessions.get(ctx));
  // Use a different NOT NULL column from the membership guard so revoked
  // sessions are not confused with membership changes in SQLite/D1 batches.
  return value && { ...value, column: 'updatedAt' };
}
export async function guardFaceHttpReplay(ctx: HrContext) {
  if (sessions.has(ctx))
    await atomic(() => [permissionGuard(ctx), faceHttpSessionGuard(ctx)]);
}
