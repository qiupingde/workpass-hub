import { and, asc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrMembership } from '@/config/db/hr-core-schema';
import { hrNotificationDelivery as delivery } from '@/config/db/hr-notification-schema';
import { getContext } from '@/modules/hr/core';
import { isolatedRosterIntegrationEnabled } from '@/modules/hr/leave-management/roster-integration-gate';

import { dispatchNotifications } from './delivery';
import { refreshNotifications } from './inbox';

export async function runNotificationSweep() {
  await db()
    .update(delivery)
    .set({ status: 'unknown', reason: 'uncertain', updatedAt: Date.now() })
    .where(
      and(
        eq(delivery.status, 'sending'),
        sql`${delivery.leaseUntil} < ${Date.now()}`
      )
    );
  const results = [];
  let offset = 0;
  for (;;) {
    const members = await db()
      .select()
      .from(hrMembership)
      .where(eq(hrMembership.active, true))
      .orderBy(asc(hrMembership.id))
      .limit(50)
      .offset(offset);
    if (!members.length) break;
    offset += members.length;
    for (const m of members) {
      try {
        const ctx = await getContext(m.userId, m.companyId);
        // The sweep is an internal reader, not a legacy client. Production
        // remains fixed-format until the roster integration gate is released.
        await refreshNotifications(
          ctx,
          false,
          undefined,
          isolatedRosterIntegrationEnabled()
        );
        const result = await dispatchNotifications(ctx);
        results.push({ companyId: m.companyId, userId: m.userId, ...result });
      } catch {
        results.push({ companyId: m.companyId, userId: m.userId, error: true });
      }
    }
  }
  return results;
}
