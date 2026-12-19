import { z } from 'zod';

import { hrLeaveApprovalTask } from '@/config/db/hr-leave-management-schema';

import { validLeaveApprovalTasks } from './workflow-task-integrity';

type Task = typeof hrLeaveApprovalTask.$inferSelect;

/** Proposed immutable replacement event. This validator is not an authorization check. */
export type LeaveTaskReplacement = {
  companyId: string;
  requestId: string;
  stepIndex: number;
  fromTaskId: string;
  toTaskId: string;
  actorId: string;
  reason: string;
  requestVersion: number;
};

const stageSchema = z
  .array(
    z.object({
      mode: z.enum(['any', 'all']),
      kind: z.enum(['users', 'hr', 'foreman', 'roles', 'positions']),
      approvers: z
        .array(z.object({ userId: z.string().min(1).max(100) }))
        .min(1)
        .max(20),
    })
  )
  .min(1)
  .max(5);
const eventSchema = z
  .object({
    companyId: z.string().min(1).max(100),
    requestId: z.string().min(1).max(100),
    stepIndex: z.number().int().min(0).max(4),
    fromTaskId: z.string().min(1).max(100),
    toTaskId: z.string().min(1).max(100),
    actorId: z.string().min(1).max(100),
    reason: z.string().trim().min(1).max(1000),
    requestVersion: z.number().int().positive().safe(),
  })
  .strict();

/**
 * Check a complete proposed replacement history against the original snapshot.
 * The caller must independently authorize the actor, replacement and live scope,
 * and bind all checked rows to the same atomic write. No production path calls
 * this candidate until storage, scope and concurrency guards are implemented.
 */
type ReplacementHistoryInput = {
  companyId: string;
  requestId: string;
  stages: unknown;
  stepCount: number;
  currentStep: number;
  requestVersion: number;
  tasks: Task[];
  replacements: LeaveTaskReplacement[];
  /** Read-only history projection; write paths omit this and require pending. */
  terminalStatus?: 'approved' | 'rejected' | 'cancelled';
};

export function resolveLeaveReplacementHistory(
  input: ReplacementHistoryInput
): Task[] | undefined {
  const parsed = stageSchema.safeParse(input.stages);
  if (
    !parsed.success ||
    !Number.isSafeInteger(input.requestVersion) ||
    input.requestVersion < 1 ||
    input.replacements.length > 500 ||
    input.tasks.length > 600
  )
    return undefined;
  const stages = parsed.data;
  const byId = new Map<string, Task>();
  for (const task of input.tasks) {
    if (
      !task.id ||
      byId.has(task.id) ||
      task.companyId !== input.companyId ||
      task.requestId !== input.requestId
    )
      return undefined;
    byId.set(task.id, task);
  }
  const outgoing = new Map<string, LeaveTaskReplacement>();
  const versions = new Set<number>();
  const incoming = new Set<string>();
  for (const raw of input.replacements) {
    const p = eventSchema.safeParse(raw);
    if (!p.success) return undefined;
    const e = p.data;
    const from = byId.get(e.fromTaskId),
      to = byId.get(e.toTaskId);
    if (
      e.companyId !== input.companyId ||
      e.requestId !== input.requestId ||
      e.fromTaskId === e.toTaskId ||
      e.requestVersion >= input.requestVersion ||
      versions.has(e.requestVersion) ||
      outgoing.has(e.fromTaskId) ||
      incoming.has(e.toTaskId) ||
      !from ||
      !to ||
      from.stepIndex !== e.stepIndex ||
      to.stepIndex !== e.stepIndex ||
      from.selectorKind !== to.selectorKind ||
      from.userId === to.userId ||
      from.decision !== 'pending' ||
      from.decidedAt !== null ||
      from.reason !== ''
    )
      return undefined;
    versions.add(e.requestVersion);
    outgoing.set(e.fromTaskId, e);
    incoming.add(e.toTaskId);
  }
  const visited = new Set<string>();
  const projected: Task[] = [];
  const effective: Task[] = [];
  for (const [index, stage] of stages.entries()) {
    const activeUsers = new Set<string>();
    for (const approver of stage.approvers) {
      const roots = input.tasks.filter(
        (t) =>
          t.stepIndex === index &&
          t.userId === approver.userId &&
          !incoming.has(t.id)
      );
      if (roots.length !== 1) return undefined;
      let task = roots[0];
      let previousVersion = 0;
      while (true) {
        if (visited.has(task.id)) return undefined;
        visited.add(task.id);
        const event = outgoing.get(task.id);
        if (!event) break;
        if (
          event.requestVersion <= previousVersion ||
          event.stepIndex > input.currentStep
        )
          return undefined;
        previousVersion = event.requestVersion;
        task = byId.get(event.toTaskId)!;
      }
      if (activeUsers.has(task.userId)) return undefined;
      activeUsers.add(task.userId);
      // Reuse the existing stage/quorum checks without changing the source data.
      projected.push({ ...task, userId: approver.userId });
      effective.push(task);
    }
  }
  const current = effective.filter(
    (task) => task.stepIndex === input.currentStep
  );
  const currentStage = stages[input.currentStep];
  if (input.terminalStatus) {
    if (!currentStage) return undefined;
    if (
      effective.some((task) =>
        task.decision === 'pending'
          ? task.decidedAt !== null || task.reason !== ''
          : !Number.isSafeInteger(task.decidedAt) ||
            (task.decidedAt ?? 0) <= 0 ||
            !task.reason.trim()
      )
    )
      return undefined;
    const rejected = effective.filter((task) => task.decision === 'rejected');
    if (
      (input.terminalStatus === 'approved' &&
        (input.currentStep !== input.stepCount - 1 ||
          rejected.length > 0 ||
          (currentStage.mode === 'all'
            ? current.some((task) => task.decision !== 'approved')
            : current.filter((task) => task.decision === 'approved').length !==
              1))) ||
      (input.terminalStatus === 'rejected' &&
        (rejected.length !== 1 ||
          rejected[0].stepIndex !== input.currentStep ||
          (currentStage.mode === 'any' &&
            current.some((task) => task.decision === 'approved')))) ||
      (input.terminalStatus === 'cancelled' &&
        (rejected.length > 0 ||
          (currentStage.mode === 'any' &&
            current.some((task) => task.decision === 'approved'))))
    )
      return undefined;
  }
  const pendingProjection = input.terminalStatus
    ? projected.map((task) =>
        task.stepIndex === input.currentStep &&
        (task.decision === 'rejected' ||
          (currentStage?.mode === 'any' && task.decision === 'approved'))
          ? { ...task, decision: 'pending' }
          : task
      )
    : projected;
  if (
    visited.size !== input.tasks.length ||
    !validLeaveApprovalTasks(
      input.stages,
      input.stepCount,
      input.currentStep,
      pendingProjection
    )
  )
    return undefined;
  return effective;
}

export function validLeaveReplacementHistory(
  input: ReplacementHistoryInput
): boolean {
  return resolveLeaveReplacementHistory(input) !== undefined;
}
