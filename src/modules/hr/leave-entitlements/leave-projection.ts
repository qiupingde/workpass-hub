import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrLeaveRevocation } from '@/config/db/hr-leave-entitlement-schema';
import type { ManagedLeaveListFields } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

type Projection = Pick<
  ManagedLeaveListFields,
  'canRequestRevocation' | 'revocation'
>;

/** Adds only capabilities and an opaque link to already-authorized leave rows. */
export async function leaveRevocationFields(
  ctx: HrContext,
  rows: Array<{ id: string; personId: string; status: string }>
): Promise<Map<string, Projection>> {
  const manager = ctx.permissions.includes('leave.entitlement');
  const visible = rows.filter(
    (row) => manager || row.personId === ctx.personId
  );
  const result = new Map<string, Projection>(
    rows.map((row) => [row.id, { canRequestRevocation: false }])
  );
  if (!visible.length) return result;
  const ids = JSON.stringify(visible.map((row) => row.id));
  // One bounded query per leave page. Pending wins even if timestamps tie;
  // management reasons, refunds and account identifiers never enter this DTO.
  type LinkRow = {
    id: string;
    requestId: string;
    status: NonNullable<ManagedLeaveListFields['revocation']>['status'];
  };
  const latest = (await db()
    .all(sql`select id, request_id as "requestId", status from (
    select id, request_id, status,
      row_number() over(partition by request_id order by
        case when status='pending' then 0 else 1 end,
        requested_at desc, id desc) as position
    from ${hrLeaveRevocation}
    where company_id=${ctx.companyId}
      and request_id in(select value from json_each(${ids}))
  ) where position=1`)) as LinkRow[];
  const byRequest = new Map(latest.map((row) => [row.requestId, row]));
  for (const row of visible) {
    const revocation = byRequest.get(row.id);
    result.set(row.id, {
      // Payroll blocks approval, not filing a request or rejecting it.
      canRequestRevocation:
        row.status === 'approved' && revocation?.status !== 'pending',
      ...(revocation
        ? {
            revocation: {
              id: revocation.id,
              status: revocation.status,
              canOpen: true,
            },
          }
        : {}),
    });
  }
  return result;
}
