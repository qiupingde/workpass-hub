import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkLimitOperation,
  WorkLimitTarget,
} from '@/config/hr/work-limits';

import { prepareAttendanceDrafts } from '../attendance/calculations';
import { assertPermission, permissionGuard, validateAssignment } from '../core';
import {
  assertTimeLeaveClear,
  timeLeaveApprovalGuard,
} from '../leave-attendance';
import { prepareRosterOverlapProofs } from '../leave-management/overlap';
import { identity, note } from '../operations/shared';
import { assertTimeMonthWritable } from '../operations/time-adoption';
import { prepareTimeSave, prepareTimeSubmit } from '../operations/time-plan';
import { prepareBatchWorkLimitIntent } from '../time-batches/commands';
import { targetScopeCondition } from './access';
import {
  cleanOperation,
  current,
  limitGuard,
  operationSchema,
  WorkLimitError,
  type WorkLimitChange,
} from './shared';

export function targetVersionCondition(
  ctx: HrContext,
  targets: WorkLimitTarget[]
) {
  return sql`not exists(select 1 from json_each(${JSON.stringify(targets.map((t) => ({ id: t.timesheetId, version: t.beforeVersion, personId: t.personId, siteId: t.siteId, date: t.date })))}) t where case when json_extract(t.value,'$.version') is null then exists(select 1 from ${hrTimesheet} where ${hrTimesheet.id}=json_extract(t.value,'$.id')) else not exists(select 1 from ${hrTimesheet} where ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.id}=json_extract(t.value,'$.id') and ${hrTimesheet.personId}=json_extract(t.value,'$.personId') and ${hrTimesheet.siteId}=json_extract(t.value,'$.siteId') and ${hrTimesheet.date}=json_extract(t.value,'$.date') and ${hrTimesheet.version}=json_extract(t.value,'$.version')) end)`;
}
export async function prepareWorkLimitIntent(
  ctx: HrContext,
  raw: unknown,
  targetIds?: string[]
) {
  let operation = cleanOperation(operationSchema.parse(raw));
  // Attendance and batch preparation validate current membership themselves.
  // Manual time preparation is also used by older internal callers, so it
  // retains the explicit check at this boundary.
  if (operation.action.startsWith('time.')) await current(ctx);
  let changes: WorkLimitChange[] = [],
    guards: (q: any) => AtomicStep[] = () => [];
  const data = operation.data;
  if (operation.action === 'time.save') {
    const p = await prepareTimeSave(ctx, data, { targetId: targetIds?.[0] });
    if (
      p.limitChange.before &&
      (p.limitChange.before.version !== data.version ||
        !['draft', 'rejected'].includes(p.limitChange.before.status))
    )
      throw new WorkLimitError('work_limit_source_changed');
    changes = [p.limitChange];
    operation = cleanOperation({ action: operation.action, data: p.data });
  } else if (operation.action === 'time.submit') {
    const p = await prepareTimeSubmit(ctx, data);
    if (
      p.limitChange.before!.version !== data.version ||
      p.limitChange.before!.status !== 'draft'
    )
      throw new WorkLimitError('work_limit_source_changed');
    changes = [p.limitChange];
    operation = cleanOperation({ action: operation.action, data: p.data });
  } else if (operation.action === 'time.approve') {
    assertPermission(ctx, 'time.approve');
    const parsed = identity
      .extend({ reason: note.optional(), changeReason: note.optional() })
      .parse(data);
    const [t] = await db()
      .select()
      .from(hrTimesheet)
      .where(
        and(
          eq(hrTimesheet.id, parsed.id),
          eq(hrTimesheet.companyId, ctx.companyId)
        )
      );
    if (!t || t.status !== 'submitted' || t.version !== parsed.version)
      throw new WorkLimitError('work_limit_source_changed');
    await validateAssignment(ctx, t.personId, t.siteId, t.date);
    await assertTimeMonthWritable(ctx, t.personId, t.date);
    const rosterProofs = await prepareRosterOverlapProofs(
      ctx,
      t.personId,
      t.date,
      t.date,
      [{ date: t.date, startMinute: 0, endMinute: 1440, chargeMinutes: 1440 }],
      'attendance'
    );
    const verified = rosterProofs.map((p) => p.id);
    await assertTimeLeaveClear(ctx, t, verified);
    guards = () => [
      ...rosterProofs.map((p) => p.guard),
      timeLeaveApprovalGuard(ctx, t, verified),
    ];
    changes = [
      {
        before: t as WorkLimitChange['before'],
        after: { ...t, status: 'approved' },
      },
    ];
    operation = cleanOperation({ action: operation.action, data: parsed });
  } else if (operation.action === 'attendance.drafts.create') {
    const p = await prepareAttendanceDrafts(
      ctx,
      { ...data, idempotencyKey: 'work-limit-preview' },
      { targetIds }
    );
    changes = p.drafts.map((d) => ({
      before: null,
      after: {
        id: d.id!,
        personId: d.personId,
        siteId: d.siteId,
        date: d.date,
        normalMinutes: d.normalMinutes,
        otMinutes: d.otMinutes ?? 0,
        status: 'draft',
      },
    }));
    operation = {
      action: operation.action,
      data: {
        calculationId: p.data.calculationId,
        expectedFingerprint: p.data.expectedFingerprint,
      },
    };
    guards = p.guards;
  } else {
    const p = await prepareBatchWorkLimitIntent(ctx, operation.action, data);
    operation = p.operation;
    changes = p.changes;
    guards = p.guards;
  }
  return {
    operation,
    changes,
    guards: (q: any, targets: WorkLimitTarget[]): AtomicStep[] => [
      permissionGuard(ctx),
      ...guards(q),
      limitGuard(
        ctx,
        and(
          targetVersionCondition(ctx, targets),
          targetScopeCondition(ctx, sql`${JSON.stringify(targets)}`)
        )!
      ),
    ],
  };
}
