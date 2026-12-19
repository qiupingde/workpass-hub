import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';
import {
  assertTimeLeaveClear,
  timeLeaveApprovalGuard,
} from '../leave-attendance';
import { prepareRosterOverlapProofs } from '../leave-management/overlap';
import { prepareWorkLimitPlan, workLimitTargetIds } from '../work-limits/plan';
import { cleanOperation, readAuthorization } from '../work-limits/shared';
import { workLimitRevisionSteps } from '../work-limits/source';
import {
  cents,
  changed,
  claim,
  Data,
  day,
  event,
  identity,
  idSchema,
  meta,
  note,
  paymentInput,
  payrollLines,
  positiveCents,
  requestKey,
  requiredNote,
  row,
  today,
  version,
} from './shared';
import { assertTimeMonthWritable, timeAdoptionGuard } from './time-adoption';
import { prepareTimeHolidayGuards } from './time-holiday';
import { prepareTimeSave, prepareTimeSubmit } from './time-plan';
import { assignmentGuard } from './time-scope';
import { hasOperationReceipt, write } from './write';

export async function timeCommands(ctx: HrContext, action: string, raw: Data) {
  const changeReason = z
    .string()
    .trim()
    .max(2000)
    .optional()
    .parse(raw.changeReason);
  if (action === 'time.save') {
    const replay = await hasOperationReceipt(ctx, raw.idempotencyKey),
      authorization = readAuthorization(raw.workLimitAuthorization);
    const initial = await prepareTimeSave(ctx, raw, {
      adoptionValidated: replay,
    });
    const ids = replay
      ? undefined
      : await workLimitTargetIds(
          ctx,
          cleanOperation({ action, data: initial.data }),
          authorization
        );
    const p =
      ids && !raw.id
        ? await prepareTimeSave(ctx, raw, {
            targetId: ids[0],
            scopeValidated: true,
            adoptionValidated: true,
          })
        : initial;
    const plan = replay
      ? null
      : await prepareWorkLimitPlan(ctx, {
          operation: { action, data: p.data },
          changes: [p.limitChange],
          authorization,
          requestKey: String(raw.idempotencyKey ?? ''),
        });
    const result = await write(ctx, action, p.data, { id: p.id }, (q) => [
      ...(plan?.before(q) ?? []),
      ...p.build(q),
      ...(plan?.after(q) ?? []),
    ]);
    return plan ? plan.result(result) : result;
  }
  if (action === 'time.submit') {
    const replay = await hasOperationReceipt(ctx, raw.idempotencyKey);
    const p = await prepareTimeSubmit(ctx, raw, {
      adoptionValidated: replay,
      replay,
    });
    const plan = replay
      ? null
      : await prepareWorkLimitPlan(ctx, {
          operation: { action, data: p.data },
          changes: [p.limitChange],
          authorization: readAuthorization(raw.workLimitAuthorization),
          requestKey: String(raw.idempotencyKey ?? ''),
        });
    const result = await write(ctx, action, p.data, { id: p.id }, (q) => [
      ...(plan?.before(q) ?? []),
      ...p.build(q),
      ...(plan?.after(q) ?? []),
    ]);
    return plan ? plan.result(result) : result;
  }
  if (action === 'time.void') {
    assertPermission(ctx, 'time.write');
    const data = identity
      .extend({ reason: requiredNote, idempotencyKey: requestKey.optional() })
      .parse(raw);
    const time = await row(ctx, hrTimesheet, data.id);
    await validateAssignment(ctx, time.personId, time.siteId, time.date);
    if (!(await hasOperationReceipt(ctx, raw.idempotencyKey)))
      await assertTimeMonthWritable(ctx, time.personId, time.date);
    if (['submitted', 'approved'].includes(time.status))
      assertPermission(ctx, 'time.approve');
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        timeAdoptionGuard(ctx, time.personId, time.date),
        assignmentGuard(ctx, time.personId, time.siteId, time.date),
        claim(
          ctx,
          hrTimesheet,
          time.id,
          data.version,
          inArray(
            hrTimesheet.status,
            ctx.permissions.includes('time.approve')
              ? ['draft', 'rejected', 'submitted', 'approved']
              : ['draft', 'rejected']
          )
        ),
        q
          .update(hrTimesheet)
          .set({
            status: 'void',
            reviewReason: data.reason,
            reviewedBy: ctx.userId,
            reviewedAt: Date.now(),
            ...changed(hrTimesheet),
          })
          .where(eq(hrTimesheet.id, time.id)),
        q
          .insert(hrTimeline)
          .values(
            event(
              ctx,
              time.personId,
              action,
              '工时作废',
              'timesheet',
              time.id,
              time.date,
              { reason: data.reason }
            )
          ),
        ...workLimitRevisionSteps(q, ctx, [
          { personId: time.personId, date: time.date },
        ]),
      ]
    );
  }
  if (['time.submit', 'time.approve', 'time.reject'].includes(action)) {
    assertPermission(
      ctx,
      action === 'time.submit' ? 'time.write' : 'time.approve'
    );
    const data = identity
      .extend({
        reason: note.optional(),
        idempotencyKey: requestKey.optional(),
      })
      .parse(raw);
    const time = await row(ctx, hrTimesheet, data.id);
    await validateAssignment(ctx, time.personId, time.siteId, time.date);
    const replay = await hasOperationReceipt(ctx, raw.idempotencyKey);
    if (!replay) await assertTimeMonthWritable(ctx, time.personId, time.date);
    if (action === 'time.reject' && !data.reason)
      throw new Error('A rejection reason is required');
    const rosterProofs =
      action === 'time.approve' && !replay
        ? await prepareRosterOverlapProofs(
            ctx,
            time.personId,
            time.date,
            time.date,
            [
              {
                date: time.date,
                startMinute: 0,
                endMinute: 1440,
                chargeMinutes: 1440,
              },
            ],
            'attendance'
          )
        : [];
    if (action === 'time.approve' && !replay)
      await assertTimeLeaveClear(
        ctx,
        time,
        rosterProofs.map((p) => p.id)
      );
    const holidayGuards =
      action === 'time.approve' && !replay
        ? await prepareTimeHolidayGuards(ctx, time)
        : [];
    const status =
      action === 'time.submit'
        ? 'submitted'
        : action === 'time.approve'
          ? 'approved'
          : 'rejected';
    const expected = action === 'time.submit' ? ['draft'] : ['submitted'];
    const commandData = {
      ...data,
      changeReason,
      ...(raw.workLimitAuthorization === undefined
        ? {}
        : {
            workLimitAuthorization: readAuthorization(
              raw.workLimitAuthorization
            ),
          }),
    };
    const plan =
      action === 'time.approve' && !replay
        ? await prepareWorkLimitPlan(ctx, {
            operation: { action: 'time.approve', data: commandData },
            changes: [
              {
                before: time,
                after: {
                  ...time,
                  status: 'approved',
                  version: time.version + 1,
                },
              },
            ],
            authorization: readAuthorization(raw.workLimitAuthorization),
            requestKey: String(raw.idempotencyKey ?? ''),
          })
        : null;
    const result = await write(
      ctx,
      action,
      commandData,
      { id: data.id },
      (q) => [
        ...(plan?.before(q) ?? []),
        ...holidayGuards,
        ...rosterProofs.map((proof) => proof.guard),
        action === 'time.approve' &&
          timeLeaveApprovalGuard(
            ctx,
            time,
            rosterProofs.map((p) => p.id)
          ),
        timeAdoptionGuard(ctx, time.personId, time.date),
        assignmentGuard(ctx, time.personId, time.siteId, time.date),
        claim(
          ctx,
          hrTimesheet,
          data.id,
          data.version,
          inArray(hrTimesheet.status, expected)
        ),
        q
          .update(hrTimesheet)
          .set({
            status,
            ...changed(hrTimesheet),
            ...(action === 'time.submit'
              ? { submittedBy: ctx.userId, submittedAt: Date.now() }
              : {
                  reviewedBy: ctx.userId,
                  reviewedAt: Date.now(),
                  reviewReason: data.reason ?? '',
                }),
          })
          .where(eq(hrTimesheet.id, data.id)),
        q
          .insert(hrTimeline)
          .values(
            event(
              ctx,
              time.personId,
              action,
              action === 'time.submit'
                ? '工时已提交'
                : action === 'time.approve'
                  ? '工时已审核'
                  : '工时已退回',
              'timesheet',
              data.id,
              time.date,
              { reason: data.reason ?? '', siteId: time.siteId }
            )
          ),
        ...(plan
          ? plan.after(q)
          : workLimitRevisionSteps(q, ctx, [
              { personId: time.personId, date: time.date },
            ])),
      ]
    );
    return plan ? plan.result(result) : result;
  }
  throw new Error('Unsupported HR operations command');
}
