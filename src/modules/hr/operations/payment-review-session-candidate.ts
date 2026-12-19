import { eq, sql } from 'drizzle-orm';

import { guard, type AtomicStep } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import { session } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';

/** Optional only for direct isolated service tests. HTTP always supplies the
 * trusted session id from the authenticated cookie, never from request data. */
export function paymentReviewSessionGuard(
  ctx: HrContext,
  trustedSessionId?: string
): AtomicStep | false {
  if (!trustedSessionId) return false;
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${session} where ${session.id}=${trustedSessionId} and ${session.userId}=${ctx.userId} and ${session.expiresAt} > unixepoch('now')*1000+999)`,
    message: 'Please sign in.',
  });
}
