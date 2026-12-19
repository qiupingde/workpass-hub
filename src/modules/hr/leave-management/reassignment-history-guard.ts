import { sql } from 'drizzle-orm';

import { hrLeaveTaskReassignment } from '@/config/db/hr-leave-management-schema';

type Entry = typeof hrLeaveTaskReassignment.$inferSelect;

/** Bind the complete immutable-history read to the following atomic decision. */
export function leaveReplacementHistoryUnchanged(
  companyId: string,
  requestId: string,
  history: Entry[]
) {
  const expected = JSON.stringify(history);
  return sql`(select count(*) from ${hrLeaveTaskReassignment} h where h.company_id=${companyId} and h.request_id=${requestId})=${history.length} and not exists(select 1 from ${hrLeaveTaskReassignment} h where h.company_id=${companyId} and h.request_id=${requestId} and not exists(select 1 from json_each(${expected}) e where h.id=json_extract(e.value,'$.id') and h.step_index=json_extract(e.value,'$.stepIndex') and h.from_task_id=json_extract(e.value,'$.fromTaskId') and h.to_task_id=json_extract(e.value,'$.toTaskId') and h.actor_id=json_extract(e.value,'$.actorId') and h.reason=json_extract(e.value,'$.reason') and h.request_version=json_extract(e.value,'$.requestVersion') and h.request_key=json_extract(e.value,'$.requestKey') and h.created_at=json_extract(e.value,'$.createdAt')))`;
}
