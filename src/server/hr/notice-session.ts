import { eq, sql } from 'drizzle-orm';

import { getAuth } from '@/core/auth';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import { session } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';

import { HttpError } from './http';

/** Only the HTTP adapter may obtain this identifier from verified authentication. */
export async function trustedNoticeSession(request: Request, userId: string) {
  const auth = await (
    await getAuth()
  ).api.getSession({ headers: request.headers, method: 'GET' });
  if (!auth?.session?.id || auth.user?.id !== userId)
    throw new HttpError('Please sign in.', 401);
  return auth.session.id;
}
/** Optional only for internal callers; enabled HTTP requests always pass a verified identifier. */
export function noticeSessionPredicate(ctx: HrContext, sessionId?: string) {
  return sessionId
    ? sql`exists(select 1 from ${session} s where s.id=${sessionId} and s.user_id=${ctx.userId} and s.expires_at > unixepoch('now')*1000+999)`
    : undefined;
}
export function noticeSessionGuard(ctx: HrContext, sessionId?: string) {
  if (!sessionId) return false;
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: noticeSessionPredicate(ctx, sessionId)!,
    message: 'Please sign in.',
  });
}
