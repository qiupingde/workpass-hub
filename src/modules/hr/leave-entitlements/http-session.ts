import { noticeSessionGuard } from '@/server/hr/notice-session';

import { atomic } from '@/core/db/atomic';
import type { HrContext } from '@/config/hr/types';

import { permissionGuard } from '../core';

// Bound exclusively from the verified HTTP session. Internal service calls retain
// their existing contract and cannot obtain a session identifier from request data.
const httpSessions = new WeakMap<HrContext, string>();
export function withEntitlementHttpSession(
  ctx: HrContext,
  sessionId: string
): HrContext {
  const bound = { ...ctx };
  httpSessions.set(bound, sessionId);
  return bound;
}
export function entitlementSessionGuard(ctx: HrContext) {
  return noticeSessionGuard(ctx, httpSessions.get(ctx));
}
export async function guardEntitlementHttpSession(ctx: HrContext) {
  if (!httpSessions.has(ctx)) return;
  await atomic(() => [permissionGuard(ctx), entitlementSessionGuard(ctx)]);
}
