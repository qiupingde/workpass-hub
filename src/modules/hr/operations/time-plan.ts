import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { guard, type AtomicStep } from '@/core/db/atomic';
import { hrPerson, hrTimeline } from '@/config/db/hr-core-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission, requirePerson, validateAssignment } from '../core';
import { readAuthorization, type WorkLimitChange } from '../work-limits/shared';
import {
  changed,
  claim,
  day,
  event,
  identity,
  idSchema,
  meta,
  note,
  requestKey,
  row,
  version,
  type Data,
} from './shared';
import { assertTimeMonthWritable, timeAdoptionGuard } from './time-adoption';
import { prepareTimeHolidayGuards } from './time-holiday';
import { assertTimeLeaveClear, timeLeaveApprovalGuard } from '../leave-attendance';
import { prepareRosterOverlapProofs } from '../leave-management/overlap';
import { assignmentGuard } from './time-scope';

export async function prepareTimeSave(
  ctx: HrContext,
  raw: Data,
  options: {
    targetId?: string;
    scopeValidated?: boolean;
    adoptionValidated?: boolean;
  } = {}
) {
  const action = 'time.save';
  const changeReason = z
    .string()
    .trim()
    .max(2000)
    .optional()
    .parse(raw.changeReason);

  assertPermission(ctx, 'time.write');
  const data = z
    .object({
      id: idSchema.optional(),
      version: version.optional(),
      idempotencyKey: requestKey.optional(),
      personId: idSchema,
      siteId: idSchema,
      date: day,
      startTime: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .or(z.literal(''))
        .nullable()
        .optional(),
      endTime: z
        .string()
        .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)
        .or(z.literal(''))
        .nullable()
        .optional(),
      breakMinutes: z.number().int().min(0).max(1440).default(0),
      normalMinutes: z.number().int().min(0).max(1440),
      otMinutes: z.number().int().min(0).max(1440),
      remark: note.default(''),
    })
    .parse(raw);
  if (data.normalMinutes + data.otMinutes > 1440)
    throw new Error('Daily work time cannot exceed 24 hours');
  const startTime = data.startTime || null,
    endTime = data.endTime || null;
  if (!!startTime !== !!endTime)
    throw new Error('Fill both start and end time, or leave both empty');
  if (startTime && endTime) {
    const minutes = (value: string) =>
      Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const span = minutes(endTime) - minutes(startTime);
    if (span <= 0)
      throw new Error(
        'End must follow start on the same day; split overnight work into two dates'
      );
    if (data.breakMinutes >= span) throw new Error('Break duration must be shorter than the shift.');
    if (data.normalMinutes + data.otMinutes !== span - data.breakMinutes)
      throw new Error(
        'Normal and overtime minutes must equal the time interval minus breaks'
      );
  } else if (data.breakMinutes)
    throw new Error('Break minutes require a start and end time');
  if (!options.scopeValidated) {
    await requirePerson(ctx, data.personId, { on: data.date });
    await validateAssignment(ctx, data.personId, data.siteId, data.date);
  }
  if (!options.adoptionValidated)
    await assertTimeMonthWritable(ctx, data.personId, data.date);
  const id = data.id ?? options.targetId ?? getUuid();
  const old = data.id ? await row(ctx, hrTimesheet, id) : undefined;
  if (
    old &&
    (old.personId !== data.personId ||
      old.siteId !== data.siteId ||
      old.date !== data.date)
  )
    throw new Error(
      'The worker, site and date of an existing entry cannot change'
    );
  if (old && !data.version) throw new Error('Version is required');
  const values = {
    startTime,
    endTime,
    breakMinutes: data.breakMinutes,
    normalMinutes: data.normalMinutes,
    otMinutes: data.otMinutes,
    remark: data.remark,
    status: 'draft',
  };
  return {
    id,
    data: {
      ...data,
      changeReason,
      ...(raw.workLimitAuthorization === undefined
        ? {}
        : {
            workLimitAuthorization: readAuthorization(
              raw.workLimitAuthorization
            ),
          }),
    },
    limitChange: {
      before: old ?? null,
      after: {
        id,
        personId: data.personId,
        siteId: data.siteId,
        date: data.date,
        normalMinutes: data.normalMinutes,
        otMinutes: data.otMinutes,
        status: 'draft' as const,
        version: old ? old.version + 1 : 1,
      },
    } as WorkLimitChange,
    build: (q: any): AtomicStep[] => [
      timeAdoptionGuard(ctx, data.personId, data.date),
      assignmentGuard(ctx, data.personId, data.siteId, data.date),
      guard({
        table: hrPerson,
        column: 'status',
        where: and(
          eq(hrPerson.id, data.personId),
          eq(hrPerson.companyId, ctx.companyId)
        ),
        require: sql`not exists (select 1 from ${hrTimesheet} where ${hrTimesheet.companyId} = ${ctx.companyId} and ${hrTimesheet.personId} = ${data.personId} and ${hrTimesheet.date} = ${data.date} and ${hrTimesheet.id} <> ${id} and ${hrTimesheet.status} <> 'void' and ((${hrTimesheet.siteId} = ${data.siteId} and (${hrTimesheet.startTime} is null or ${startTime} is null)) or (${startTime} is not null and ${hrTimesheet.startTime} is not null and ${hrTimesheet.startTime} < ${endTime} and ${hrTimesheet.endTime} > ${startTime})))`,
        message:
          'This worker has an overlapping time interval or a duplicate daily total. Check the existing entries.',
      }),
      old &&
        claim(
          ctx,
          hrTimesheet,
          id,
          data.version!,
          inArray(hrTimesheet.status, ['draft', 'rejected'])
        ),
      old
        ? q
            .update(hrTimesheet)
            .set({ ...values, ...changed(hrTimesheet) })
            .where(eq(hrTimesheet.id, id))
        : q.insert(hrTimesheet).values({
            id,
            companyId: ctx.companyId,
            personId: data.personId,
            siteId: data.siteId,
            date: data.date,
            ...values,
            ...meta(ctx),
          }),
      guard({
        table: hrPerson,
        column: 'fullName',
        where: eq(hrPerson.id, data.personId),
        require: sql`(select coalesce(sum(${hrTimesheet.normalMinutes} + ${hrTimesheet.otMinutes}), 0) from ${hrTimesheet} where ${hrTimesheet.companyId} = ${ctx.companyId} and ${hrTimesheet.personId} = ${data.personId} and ${hrTimesheet.date} = ${data.date} and ${hrTimesheet.status} <> 'void') <= 1440`,
        message:
          'Combined work time across sites cannot exceed 24 hours per day',
      }),
      q.insert(hrTimeline).values(
        event(
          ctx,
          data.personId,
          action,
          '工时登记',
          'timesheet',
          id,
          data.date,
          {
            siteId: data.siteId,
            startTime,
            endTime,
            breakMinutes: data.breakMinutes,
            normalMinutes: data.normalMinutes,
            otMinutes: data.otMinutes,
            before: old
              ? {
                  normalMinutes: old.normalMinutes,
                  otMinutes: old.otMinutes,
                  remark: old.remark,
                }
              : null,
            remark: data.remark,
          }
        )
      ),
    ],
  };
}
export async function prepareTimeSubmit(
  ctx: HrContext,
  raw: Data,
  options: {
    time?: typeof hrTimesheet.$inferSelect;
    scopeValidated?: boolean;
    adoptionValidated?: boolean;
    /** Internal successful-receipt replay only; never supplied by a client body. */
    replay?: boolean;
  } = {}
) {
  assertPermission(ctx, 'time.write');
  const data = identity
    .extend({ reason: note.optional(), idempotencyKey: requestKey.optional() })
    .parse(raw);
  const time =
    options.time ??
    (await row<typeof hrTimesheet.$inferSelect>(ctx, hrTimesheet, data.id));
  if (time.companyId !== ctx.companyId || time.id !== data.id)
    throw new Error('Record not found in this company');
  if (!options.scopeValidated)
    await validateAssignment(ctx, time.personId, time.siteId, time.date);
  if (!options.adoptionValidated)
    await assertTimeMonthWritable(ctx, time.personId, time.date);
  const proofs = options.replay
    ? []
    : await prepareRosterOverlapProofs(
        ctx,
        time.personId,
        time.date,
        time.date,
        [{ date: time.date, startMinute: 0, endMinute: 1440, chargeMinutes: 1440 }],
        'attendance'
      );
  const verified = proofs.map((proof) => proof.id);
  if (!options.replay) await assertTimeLeaveClear(ctx, time, verified);
  const holidayGuards = options.replay
    ? []
    : await prepareTimeHolidayGuards(ctx, time);
  return {
    id: data.id,
    limitChange: {
      before: time,
      after: {
        ...time,
        status: 'submitted' as const,
        version: time.version + 1,
      },
    } as WorkLimitChange,
    data: {
      ...data,
      ...(raw.workLimitAuthorization === undefined
        ? {}
        : {
            workLimitAuthorization: readAuthorization(
              raw.workLimitAuthorization
            ),
          }),
      changeReason: z
        .string()
        .trim()
        .max(2000)
        .optional()
        .parse(raw.changeReason),
    },
    build: (q: any): AtomicStep[] => [
      ...holidayGuards,
      ...proofs.map((proof) => proof.guard),
      timeLeaveApprovalGuard(ctx, time, verified),
      timeAdoptionGuard(ctx, time.personId, time.date),
      assignmentGuard(ctx, time.personId, time.siteId, time.date),
      claim(
        ctx,
        hrTimesheet,
        time.id,
        data.version,
        eq(hrTimesheet.status, 'draft')
      ),
      q
        .update(hrTimesheet)
        .set({
          status: 'submitted',
          ...changed(hrTimesheet),
          submittedBy: ctx.userId,
          submittedAt: Date.now(),
        })
        .where(eq(hrTimesheet.id, time.id)),
      q
        .insert(hrTimeline)
        .values(
          event(
            ctx,
            time.personId,
            'time.submit',
            '工时已提交',
            'timesheet',
            time.id,
            time.date,
            { reason: data.reason ?? '', siteId: time.siteId }
          )
        ),
    ],
  };
}
