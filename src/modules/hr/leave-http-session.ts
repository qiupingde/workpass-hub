import { noticeSessionGuard } from '@/server/hr/notice-session';

import { atomic, type AtomicStep } from '@/core/db/atomic';
import type { HrContext } from '@/config/hr/types';

import { permissionGuard } from './core';

// Only the HTTP adapter binds a verified session; internal calls remain unchanged.
const sessions = new WeakMap<HrContext, string>();
export function withLeaveHttpSession(
  ctx: HrContext,
  sessionId: string
): HrContext {
  const bound = { ...ctx };
  sessions.set(bound, sessionId);
  return bound;
}
export function leaveHttpSessionGuard(ctx: HrContext) {
  const guard = noticeSessionGuard(ctx, sessions.get(ctx));
  // SQLite/D1 report the failing NOT NULL column rather than the predicate.
  // Keep this column distinct from the other leave guards so a revoked
  // session is not confused with a membership or version conflict.
  return guard && { ...guard, column: 'updatedAt' };
}
export async function guardLeaveHttpReplay(ctx: HrContext, extra?: AtomicStep) {
  if (!sessions.has(ctx)) return;
  await atomic(() => [permissionGuard(ctx), leaveHttpSessionGuard(ctx), extra]);
}
