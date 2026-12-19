import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { hrLeaveApprovalTask } from '@/config/db/hr-leave-management-schema';

export const LEAVE_TASKS_INCONSISTENT =
  'Leave approval tasks are inconsistent. Contact HR.';
const frozenStages = z
  .array(
    z
      .object({
        mode: z.enum(['any', 'all']),
        kind: z.enum(['users', 'hr', 'foreman', 'roles', 'positions']),
        approvers: z
          .array(z.object({ userId: z.string().min(1).max(100) }).passthrough())
          .min(1)
          .max(20),
      })
      .passthrough()
  )
  .min(1)
  .max(5);

type Task = typeof hrLeaveApprovalTask.$inferSelect;

/** Pending requests must still contain the exact frozen route and valid prior decisions. */
export function validLeaveApprovalTasks(
  raw: unknown,
  stepCount: number,
  currentStep: number,
  tasks: Task[]
): boolean {
  const result = frozenStages.safeParse(raw);
  if (
    !result.success ||
    result.data.length !== stepCount ||
    !Number.isInteger(currentStep) ||
    currentStep < 0 ||
    currentStep >= stepCount
  )
    return false;
  const stages = result.data;
  if (
    tasks.length !==
    stages.reduce((sum, stage) => sum + stage.approvers.length, 0)
  )
    return false;
  for (const [index, stage] of stages.entries()) {
    const expected = stage.approvers.map((entry) => entry.userId);
    if (new Set(expected).size !== expected.length) return false;
    const actual = tasks.filter((task) => task.stepIndex === index);
    if (
      actual.length !== expected.length ||
      actual.some(
        (task) =>
          !expected.includes(task.userId) ||
          task.selectorKind !== stage.kind ||
          !['pending', 'approved'].includes(task.decision)
      )
    )
      return false;
    if (
      index < currentStep &&
      (stage.mode === 'all'
        ? actual.some((task) => task.decision !== 'approved')
        : !actual.some((task) => task.decision === 'approved'))
    )
      return false;
    if (
      index === currentStep &&
      stage.mode === 'any' &&
      actual.some((task) => task.decision === 'approved')
    )
      return false;
    if (
      index > currentStep &&
      actual.some((task) => task.decision !== 'pending')
    )
      return false;
  }
  return true;
}

/** Bind preflight task identities and decisions to the same transaction as approval. */
export function leaveApprovalTasksUnchanged(
  companyId: string,
  requestId: string,
  tasks: Task[]
) {
  const expected = JSON.stringify(
    tasks.map((task) => ({
      id: task.id,
      step: task.stepIndex,
      user: task.userId,
      name: task.userName,
      kind: task.selectorKind,
      decision: task.decision,
      reason: task.reason,
      decided: task.decidedAt,
    }))
  );
  return sql`(select count(*) from ${hrLeaveApprovalTask} t where t.company_id=${companyId} and t.request_id=${requestId})=${tasks.length} and not exists(select 1 from ${hrLeaveApprovalTask} t where t.company_id=${companyId} and t.request_id=${requestId} and not exists(select 1 from json_each(${expected}) e where t.id=json_extract(e.value,'$.id') and t.step_index=json_extract(e.value,'$.step') and t.user_id=json_extract(e.value,'$.user') and t.user_name=json_extract(e.value,'$.name') and t.selector_kind=json_extract(e.value,'$.kind') and t.decision=json_extract(e.value,'$.decision') and t.reason=json_extract(e.value,'$.reason') and t.decided_at is json_extract(e.value,'$.decided'))) `;
}
