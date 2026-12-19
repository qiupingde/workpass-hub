import { sql } from 'drizzle-orm';

import type { AtomicStep } from '@/core/db/atomic';
import { hrLeaveEntitlementEvent as events } from '@/config/db/hr-leave-entitlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from './shared';

/** Each bound JSON stays well below D1's per-value limit. Chunks remain in ONE atomic batch. */
export function entitlementJsonChunks(rows: unknown[]): string[] {
  const chunks: string[] = [];
  let parts: string[] = [],
    bytes = 2;
  for (const row of rows) {
    const part = JSON.stringify(row),
      size = Buffer.byteLength(part, 'utf8');
    if (size + 2 > 256 * 1024)
      throw new HrError(
        'Entitlement input exceeds the supported operation size.',
        409
      );
    if (parts.length >= 200 || bytes + size + 1 > 256 * 1024) {
      chunks.push(`[${parts.join(',')}]`);
      parts = [];
      bytes = 2;
    }
    parts.push(part);
    bytes += size + 1;
  }
  if (parts.length) chunks.push(`[${parts.join(',')}]`);
  return chunks;
}

export type EntitlementEventInput = Omit<
  typeof events.$inferInsert,
  'id' | 'companyId' | 'accountId' | 'actorId' | 'createdAt'
>;

/** Parameterized INSERT SELECT preserves permanent event-key uniqueness without thousands of statements. */
export function eventBatchSteps(
  ctx: HrContext,
  q: any,
  accountId: string,
  rows: EntitlementEventInput[]
): AtomicStep[] {
  const at = Date.now();
  return entitlementJsonChunks(rows.map((r) => ({ id: getUuid(), ...r }))).map(
    (payload) =>
      q.insert(events).select(
        q
          .select({
            id: sql`json_extract(value,'$.id')`,
            companyId: sql`${ctx.companyId}`,
            accountId: sql`${accountId}`,
            lotId: sql`json_extract(value,'$.lotId')`,
            eventKey: sql`json_extract(value,'$.eventKey')`,
            kind: sql`json_extract(value,'$.kind')`,
            grantedDelta: sql`coalesce(json_extract(value,'$.grantedDelta'),0)`,
            reservedDelta: sql`coalesce(json_extract(value,'$.reservedDelta'),0)`,
            usedDelta: sql`coalesce(json_extract(value,'$.usedDelta'),0)`,
            expiredDelta: sql`coalesce(json_extract(value,'$.expiredDelta'),0)`,
            revokedDelta: sql`coalesce(json_extract(value,'$.revokedDelta'),0)`,
            transferredOutDelta: sql`coalesce(json_extract(value,'$.transferredOutDelta'),0)`,
            requestId: sql`json_extract(value,'$.requestId')`,
            relatedEventId: sql`json_extract(value,'$.relatedEventId')`,
            transferId: sql`json_extract(value,'$.transferId')`,
            description: sql`json_extract(value,'$.description')`,
            reason: sql`json_extract(value,'$.reason')`,
            snapshotJson: sql`coalesce(json_extract(value,'$.snapshotJson'),'{}')`,
            actorId: sql`${ctx.userId}`,
            createdAt: sql`${at}`,
          })
          .from(sql`json_each(${payload})`)
      )
  );
}
