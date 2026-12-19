import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrCompany, hrPerson, hrTimeline } from '@/config/db/hr-core-schema';
import { hrLeaveAttachment } from '@/config/db/hr-leave-attachment-schema';
import {
  hrLeaveEntitlementAllocation,
  hrLeaveEntitlementEvent,
} from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveLedger,
  hrLeaveManagedRequest,
  hrLeaveSegment,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { medicalEvidenceRule } from '@/lib/hr-medical-evidence';

import {
  activePersonGuard,
  assertPermission,
  auditEvent,
  HrError,
  permissionGuard,
  requireActivePerson,
  singaporeToday,
} from './core';
import { prepareLeaveEmploymentGuard } from './core/leave-employment';
import {
  assertLeaveAttendanceClear,
  LEAVE_SEGMENTS_INCONSISTENT,
  leaveAttendanceApprovalGuard,
  leaveSegmentsApprovalGuard,
} from './leave-attendance';
import { leaveRevocationFields } from './leave-entitlements/leave-projection';
import { isolatedLeaveReassignmentEnabled } from './leave-management/reassignment-gate';
import { candidateReassignmentReviewScope } from './leave-management/reassignment-review-scope';
import {
  managedDecision,
  managedFields,
  managedSubmit,
} from './leave-management/requests';
import { isolatedRosterIntegrationEnabled } from './leave-management/roster-integration-gate';
import {
  hasManagedReview,
  leaveOwnScope,
  legacyLeaveReviewer as reviewer,
  leaveReviewScope as reviewScope,
} from './leave-management/scope';
import { current } from './leave-management/shared';
import { idSchema, requestKey } from './operations/shared';
import { previousOperation, write } from './operations/write';
import { prepareLeavePayrollAdoption } from './payroll-settlement/leave-adoption';

const reason = z.string().trim().min(1).max(1000);
const identity = z.object({
  id: idSchema,
  version: z.number().int().positive(),
});
const cancelInput = identity
  .extend({ idempotencyKey: requestKey.optional() })
  .strict();
const submitInput = z
  .object({
    leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']),
    startOn: z.iso.date(),
    endOn: z.iso.date(),
    reason,
    idempotencyKey: requestKey,
  })
  .strict();
const reviewInput = identity
  .extend({ decision: z.enum(['approved', 'rejected']), reason })
  .strict();
const paging = z.object({
  id: idSchema.optional(),
  scope: z.enum(['mine', 'review']).default('mine'),
  status: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional()
  ),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
function ownPerson(ctx: HrContext) {
  assertPermission(ctx, 'self.read');
  assertPermission(ctx, 'self.clock');
  if (!ctx.personId)
    throw new HrError(
      'Your account is not linked to an employee. Contact HR.',
      403
    );
  return ctx.personId;
}

/** Shared by inbox candidates; includes tenant scope and the exact approval boundary. */
export function leaveReviewCondition(ctx: HrContext): SQL {
  return and(eq(hrLeaveRequest.companyId, ctx.companyId), reviewScope(ctx))!;
}
export const canReviewLeave = reviewer;
export async function getLeaveInboxCandidates(
  ctx: HrContext,
  rosterV2 = false
): Promise<
  Array<{
    sourceId: string;
    personId: string;
    name: string;
    startOn: string;
    status: string;
    updatedAt: number;
    version: number;
    calculationMode?: 'roster';
  }>
> {
  const condition = and(
    eq(hrLeaveRequest.companyId, ctx.companyId),
    or(
      and(eq(hrLeaveRequest.status, 'pending'), reviewScope(ctx)),
      ctx.personId && ctx.permissions.includes('self.read')
        ? and(
            eq(hrLeaveRequest.personId, ctx.personId),
            sql`${hrLeaveRequest.status} in ('approved', 'rejected', 'cancelled')`,
            sql`${hrLeaveRequest.updatedAt} >= ${Date.now() - 30 * 86400000}`
          )
        : sql`0`
    )
  );
  // Bounded mobile projection, deliberately excluding health details and review text.
  const rows = await db()
    .select({
      sourceId: hrLeaveRequest.id,
      personId: hrLeaveRequest.personId,
      name: hrPerson.fullName,
      startOn: hrLeaveRequest.startOn,
      status: hrLeaveRequest.status,
      updatedAt: hrLeaveRequest.updatedAt,
      version: hrLeaveRequest.version,
      unsupportedMode: sql<number>`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id} and m.calculation_mode<>'fixed')`,
    })
    .from(hrLeaveRequest)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrLeaveRequest.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(condition)
    .orderBy(desc(hrLeaveRequest.updatedAt), desc(hrLeaveRequest.id))
    .limit(200);
  const rosterRows = rows.filter((row: any) => Number(row.unsupportedMode));
  if (rosterRows.length) {
    if (!rosterV2 || !isolatedRosterIntegrationEnabled())
      throw new HrError('Update your client to view this leave request.', 409);
    await managedFields(
      ctx,
      rosterRows.map((row: any) => row.sourceId),
      true
    );
  }
  return rows.map(({ unsupportedMode, ...row }: any) => ({
    ...row,
    ...(Number(unsupportedMode) ? { calculationMode: 'roster' as const } : {}),
  }));
}
/** Invalid company zones escalate rather than silently postponing a proof reminder. */
export function evidenceDue(
  dueOn: string | undefined,
  timezone: string,
  now: Date
): boolean {
  if (!dueOn) return false;
  try {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    return dueOn <= today;
  } catch {
    return true;
  }
}
/** Employee-only, in-app reminder; no proof details enter reviewer or external-channel notices. */
export async function getLeaveEvidenceInboxCandidates(
  ctx: HrContext,
  rosterV2 = false
): Promise<
  Array<{
    sourceId: string;
    personId: string;
    name: string;
    startOn: string;
    updatedAt: number;
    version: number;
    dueOn?: string;
    isDue: boolean;
    calculationMode?: 'roster';
  }>
> {
  if (
    !ctx.personId ||
    !ctx.permissions.includes('self.read') ||
    !ctx.permissions.includes('self.clock')
  )
    return [];
  const rows = await db()
    .select({
      sourceId: hrLeaveRequest.id,
      personId: hrLeaveRequest.personId,
      name: hrPerson.fullName,
      startOn: hrLeaveRequest.startOn,
      updatedAt: hrLeaveRequest.updatedAt,
      version: hrLeaveRequest.version,
      snapshot: hrLeaveManagedRequest.snapshotJson,
      calculationMode: hrLeaveManagedRequest.calculationMode,
      timezone: hrCompany.timezone,
    })
    .from(hrLeaveRequest)
    .innerJoin(hrCompany, eq(hrCompany.id, hrLeaveRequest.companyId))
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, hrLeaveRequest.personId)
      )
    )
    .innerJoin(
      hrLeaveManagedRequest,
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, hrLeaveRequest.id)
      )
    )
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.personId, ctx.personId),
        eq(hrLeaveRequest.leaveType, 'sick'),
        eq(hrLeaveRequest.status, 'pending'),
        sql`case when json_valid(${hrLeaveManagedRequest.snapshotJson}) then json_type(${hrLeaveManagedRequest.snapshotJson}, '$.definition.medicalEvidence.requiredBeforeFinalApproval') = 'true' else 0 end`,
        sql`not exists(select 1 from ${hrLeaveAttachment} a where a.company_id=${ctx.companyId} and a.request_id=${hrLeaveRequest.id} and a.person_id=${ctx.personId})`
      )
    )
    .orderBy(desc(hrLeaveRequest.updatedAt), desc(hrLeaveRequest.id))
    .limit(200);
  const rosterRows = rows.filter((row: any) => row.calculationMode !== 'fixed');
  if (rosterRows.length) {
    if (!rosterV2 || !isolatedRosterIntegrationEnabled())
      throw new HrError('Update your client to view this leave request.', 409);
    await managedFields(
      ctx,
      rosterRows.map((row: any) => row.sourceId),
      true
    );
  }
  const now = new Date();
  return rows.flatMap(
    (row: {
      sourceId: string;
      personId: string;
      name: string;
      startOn: string;
      updatedAt: number;
      version: number;
      snapshot: string;
      timezone: string;
      calculationMode: string;
    }) => {
      try {
        const snapshot = JSON.parse(row.snapshot);
        const rule = z
          .object({
            requiredBeforeFinalApproval: z.literal(true),
            dueDaysAfterStart: z.number().int().min(0).max(365).optional(),
          })
          .safeParse(snapshot?.definition?.medicalEvidence);
        if (!rule.success) return [];
        const dueOn = medicalEvidenceRule(rule.data, row.startOn)?.dueOn;
        return [
          {
            sourceId: row.sourceId,
            personId: row.personId,
            name: row.name,
            startOn: row.startOn,
            updatedAt: row.updatedAt,
            version: row.version,
            dueOn,
            isDue: evidenceDue(dueOn, row.timezone, now),
            ...(row.calculationMode === 'roster'
              ? { calculationMode: 'roster' as const }
              : {}),
          },
        ];
      } catch {
        return [];
      }
    }
  );
}
type LeaveListRow = Pick<
  typeof hrLeaveRequest.$inferSelect,
  | 'id'
  | 'personId'
  | 'leaveType'
  | 'startOn'
  | 'endOn'
  | 'reason'
  | 'status'
  | 'reviewReason'
  | 'version'
  | 'createdAt'
> & {
  personName: string;
  canCancel: number;
  canReview: number;
  proofPresent: number | null;
};

function legacyLeaveReviewSafe(ctx: HrContext) {
  // Older clients cannot represent replacement history; never offer an obsolete
  // approval in the isolated candidate environment. Owner reads remain available.
  return isolatedLeaveReassignmentEnabled()
    ? sql`not exists(select 1 from ${hrLeaveTaskReassignment} r where r.company_id=${ctx.companyId} and r.request_id=${hrLeaveRequest.id})`
    : sql`1`;
}

function leaveListCondition(ctx: HrContext, page: z.infer<typeof paging>) {
  return and(
    eq(hrLeaveRequest.companyId, ctx.companyId),
    page.scope === 'mine'
      ? eq(hrLeaveRequest.personId, ownPerson(ctx))
      : and(reviewScope(ctx, false), legacyLeaveReviewSafe(ctx)),
    page.status ? eq(hrLeaveRequest.status, page.status) : undefined,
    page.id ? eq(hrLeaveRequest.id, page.id) : undefined
  )!;
}

export async function getLeaveRequests(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
) {
  await current(ctx);
  const page = paging.parse(raw);
  const mayReview = reviewer(ctx) || (await hasManagedReview(ctx));
  if (page.scope === 'review' && !mayReview)
    throw new HrError('You cannot review leave requests.', 403);
  const condition = leaveListCondition(ctx, page);
  const legacyReviewSafe = legacyLeaveReviewSafe(ctx);
  const [items, counts, companies] = await Promise.all([
    db()
      .select({
        id: hrLeaveRequest.id,
        personId: hrLeaveRequest.personId,
        personName: hrPerson.fullName,
        leaveType: hrLeaveRequest.leaveType,
        startOn: hrLeaveRequest.startOn,
        endOn: hrLeaveRequest.endOn,
        reason: hrLeaveRequest.reason,
        status: hrLeaveRequest.status,
        reviewReason: hrLeaveRequest.reviewReason,
        version: hrLeaveRequest.version,
        createdAt: hrLeaveRequest.createdAt,
        canCancel: sql<number>`case when ${hrLeaveRequest.status} = 'pending' and ${hrLeaveRequest.personId} = ${ctx.personId || ''} then 1 else 0 end`,
        canReview: sql<number>`case when ${hrLeaveRequest.status} = 'pending' and ${reviewScope(ctx)} and ${legacyReviewSafe} then 1 else 0 end`,
        // Expose proof presence only to its owner or current-stage reviewer.
        proofPresent: sql<
          number | null
        >`case when ${hrLeaveRequest.leaveType}='sick' and ${hrLeaveRequest.status}='pending' and (${leaveOwnScope(ctx)} or ${reviewScope(ctx)}) then exists(select 1 from ${hrLeaveAttachment} a where a.company_id=${ctx.companyId} and a.request_id=${hrLeaveRequest.id} and a.person_id=${hrLeaveRequest.personId}) else null end`,
      })
      .from(hrLeaveRequest)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrLeaveRequest.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(condition)
      .orderBy(desc(hrLeaveRequest.createdAt), desc(hrLeaveRequest.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ count: sql<number>`count(*)` })
      .from(hrLeaveRequest)
      .where(condition),
    db()
      .select({ timezone: hrCompany.timezone })
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId))
      .limit(1),
  ]);
  const managed = await managedFields(
    ctx,
    items.map((item: LeaveListRow) => item.id),
    rosterV2
  );
  const revocations = await leaveRevocationFields(ctx, items);
  await current(ctx);
  const today = (() => {
    try {
      const timezone = companies[0]?.timezone;
      if (!timezone) return undefined;
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    } catch {
      return undefined;
    }
  })();
  return {
    items: items.map((item: LeaveListRow) => {
      const { proofPresent, ...publicItem } = item;
      const fields = managed.get(item.id);
      const proof = fields?.medicalEvidence;
      const medicalEvidenceStatus:
        | 'received'
        | 'missing'
        | 'overdue'
        | undefined =
        proof?.requiredBeforeFinalApproval && proofPresent !== null
          ? proofPresent
            ? 'received'
            : proof.dueOn && today && proof.dueOn < today
              ? 'overdue'
              : 'missing'
          : undefined;
      return {
        ...publicItem,
        ...fields,
        ...(medicalEvidenceStatus ? { medicalEvidenceStatus } : {}),
        ...revocations.get(item.id),
        canCancel: !fields?.snapshotIssue && !!item.canCancel,
        canReview: !fields?.snapshotIssue && !!item.canReview,
        ...(fields?.snapshotIssue
          ? { canRequestRevocation: false, revocation: undefined }
          : {}),
      };
    }),
    total: Number(counts[0]?.count || 0),
    page: page.page,
    pageSize: page.pageSize,
    canReview: mayReview,
  };
}

/** Revalidate returned rows and total using current reviewer assignments at the
 * same boundary as the HTTP session guard. Rows may have been reassigned after
 * the list query, independently of the viewer's company membership. */
export function leaveListVisibilityGuard(
  ctx: HrContext,
  raw: Record<string, unknown>,
  result: {
    items: { id: string; medicalEvidenceStatus?: string }[];
    total: number;
  }
) {
  const page = paging.parse(raw);
  const condition = leaveListCondition(ctx, page);
  const ids = result.items.map((item) => item.id);
  const evidenceIds = result.items
    .filter((item) => item.medicalEvidenceStatus !== undefined)
    .map((item) => item.id);
  return guard({
    table: hrCompany,
    column: 'createdAt',
    where: eq(hrCompany.id, ctx.companyId),
    require: and(
      sql`(select count(*) from ${hrLeaveRequest} where ${condition})=${result.total}`,
      ids.length
        ? sql`(select count(*) from ${hrLeaveRequest} where ${and(condition, inArray(hrLeaveRequest.id, ids))})=${ids.length}`
        : sql`1`,
      evidenceIds.length
        ? sql`(select count(*) from ${hrLeaveRequest} where ${and(eq(hrLeaveRequest.companyId, ctx.companyId), inArray(hrLeaveRequest.id, evidenceIds), eq(hrLeaveRequest.status, 'pending'), eq(hrLeaveRequest.leaveType, 'sick'), or(leaveOwnScope(ctx), reviewScope(ctx)))})=${evidenceIds.length}`
        : sql`1`
    )!,
    message: 'Leave visibility changed. Reload and try again.',
  });
}

export async function leaveCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false,
  candidateReassignment = false
) {
  if (candidateReassignment && !isolatedLeaveReassignmentEnabled())
    throw new HrError('Leave reassignment is not available.', 404);
  if (action === 'submit') {
    const personId = ownPerson(ctx);
    await requireActivePerson(ctx, personId);
    const managed = await managedSubmit(
      ctx,
      raw,
      rosterV2 && isolatedRosterIntegrationEnabled()
    );
    if (managed) return managed;
    const legacyRaw = { ...(raw as Record<string, unknown>) };
    if (legacyRaw.unit === 'day') delete legacyRaw.unit;
    const data = { ...submitInput.parse(legacyRaw), personId };
    const replay = await previousOperation(ctx, 'leave.submit', data);
    if (replay) return replay;
    const employmentGuard = await prepareLeaveEmploymentGuard(ctx, personId);
    const span = (Date.parse(data.endOn) - Date.parse(data.startOn)) / 86400000;
    if (span < 0 || span > 30)
      throw new HrError('Leave must cover between 1 and 31 calendar dates.');
    const id = getUuid(),
      now = Date.now();
    const value = {
      id,
      companyId: ctx.companyId,
      userId: ctx.userId,
      personId,
      leaveType: data.leaveType,
      startOn: data.startOn,
      endOn: data.endOn,
      reason: data.reason,
      status: 'pending',
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    return write(ctx, 'leave.submit', data, { id }, (q) => [
      activePersonGuard(ctx, personId),
      employmentGuard,
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists (select 1 from ${hrPerson} where ${hrPerson.id} = ${personId} and ${hrPerson.companyId} = ${ctx.companyId})`,
        message: 'Your account is not linked to an employee. Contact HR.',
      }),
      guard({
        table: hrCompany,
        column: 'uen',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`not exists (select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.companyId} = ${ctx.companyId} and ${hrLeaveRequest.personId} = ${personId} and ${hrLeaveRequest.status} in ('pending', 'approved') and ((${hrLeaveRequest.startOn} <= ${data.endOn} and ${hrLeaveRequest.endOn} >= ${data.startOn}) or exists (select 1 from ${hrLeaveSegment} where ${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id} and ${hrLeaveSegment.date} between ${data.startOn} and ${data.endOn})))`,
        message: 'Leave dates overlap an existing pending or approved request.',
      }),
      q.insert(hrLeaveRequest).values(value),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId,
          category: 'time',
          sensitivity: 'leave',
          eventType: 'leave.submitted',
          title: 'Leave requested',
          occurredOn: singaporeToday(),
          sourceType: 'leave',
          sourceId: id,
          details: {
            leaveType: data.leaveType,
            startOn: data.startOn,
            endOn: data.endOn,
          },
        })
      ),
    ]);
  }
  if (action !== 'cancel' && action !== 'review')
    throw new HrError('Unknown leave action.');
  const parsed =
    action === 'review' ? reviewInput.parse(raw) : cancelInput.parse(raw);
  const input =
    action === 'cancel' && 'idempotencyKey' in parsed && parsed.idempotencyKey
      ? { ...parsed, personId: ownPerson(ctx) }
      : parsed;
  if (action === 'cancel') {
    ownPerson(ctx);
    const prior = await previousOperation(ctx, 'leave.cancel', input);
    if (prior) {
      await atomic(() => [permissionGuard(ctx)]);
      return prior;
    }
  } else if (!reviewer(ctx) && !(await hasManagedReview(ctx))) {
    const [eligible] = candidateReassignment
      ? await db()
          .select({ id: hrLeaveRequest.id })
          .from(hrLeaveRequest)
          .where(
            and(
              eq(hrLeaveRequest.companyId, ctx.companyId),
              eq(hrLeaveRequest.id, input.id),
              candidateReassignmentReviewScope(ctx)
            )
          )
          .limit(1)
      : [];
    if (!eligible) throw new HrError('You cannot review leave requests.', 403);
  }
  try {
    const [old] = await db()
      .select()
      .from(hrLeaveRequest)
      .where(
        and(
          eq(hrLeaveRequest.companyId, ctx.companyId),
          eq(hrLeaveRequest.id, input.id)
        )
      );
    if (!old) throw new HrError('Leave request was not found.', 404);
    const managed = await managedDecision(
      ctx,
      action,
      input,
      old,
      rosterV2,
      candidateReassignment
    );
    if (managed) {
      if (
        action === 'cancel' &&
        'idempotencyKey' in input &&
        input.idempotencyKey
      )
        await atomic(() => [permissionGuard(ctx)]);
      return managed;
    }
    // A missing managed row must never turn a previously managed request into
    // a legacy request. Its remaining segments, approvals or funding facts are
    // evidence that the frozen policy metadata needs manual repair.
    const noManagedEvidence = sql`not exists(select 1 from ${hrLeaveManagedRequest} where ${hrLeaveManagedRequest.requestId}=${old.id})
    and not exists(select 1 from ${hrLeaveSegment} where ${hrLeaveSegment.requestId}=${old.id})
    and not exists(select 1 from ${hrLeaveApprovalTask} where ${hrLeaveApprovalTask.requestId}=${old.id})
    and not exists(select 1 from ${hrLeaveLedger} where ${hrLeaveLedger.requestId}=${old.id})
    and not exists(select 1 from ${hrLeaveEntitlementAllocation} where ${hrLeaveEntitlementAllocation.requestId}=${old.id})
    and not exists(select 1 from ${hrLeaveEntitlementEvent} where ${hrLeaveEntitlementEvent.requestId}=${old.id})`;
    if (action === 'cancel' && old.personId !== ctx.personId)
      throw new HrError('You may only cancel your own pending leave.', 403);
    if (
      action === 'review' &&
      (old.userId === ctx.userId || old.personId === ctx.personId)
    )
      throw new HrError('You cannot review your own leave request.', 403);
    if (old.status !== 'pending' || old.version !== input.version)
      throw new HrError(
        'Leave request changed. Refresh before continuing.',
        409
      );
    const allowed =
      action === 'cancel'
        ? eq(hrLeaveRequest.personId, ctx.personId!)
        : reviewScope(ctx);
    const [inScope] = await db()
      .select({ id: hrLeaveRequest.id })
      .from(hrLeaveRequest)
      .where(
        and(
          eq(hrLeaveRequest.id, old.id),
          eq(hrLeaveRequest.companyId, ctx.companyId),
          allowed
        )
      );
    if (!inScope)
      throw new HrError(
        'Leave is outside your assigned dates or review scope.',
        403
      );
    const [orphan] = await db()
      .select({ id: hrCompany.id })
      .from(hrCompany)
      .where(
        and(eq(hrCompany.id, ctx.companyId), sql`not (${noManagedEvidence})`)
      )
      .limit(1);
    if (orphan) throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
    const review = action === 'review' ? reviewInput.parse(raw) : null;
    const status = review?.decision || 'cancelled';
    if (status === 'approved') await assertLeaveAttendanceClear(ctx, old.id);
    const payrollAdoption =
      status === 'approved'
        ? await prepareLeavePayrollAdoption(ctx, old.id)
        : undefined;
    const values = {
      status,
      reviewReason: review?.reason || '',
      reviewedBy: review ? ctx.userId : null,
      reviewedAt: review ? Date.now() : null,
      version: old.version + 1,
      updatedAt: Date.now(),
    };
    const result = await write(
      ctx,
      `leave.${action}`,
      input,
      { id: old.id },
      (q) => [
        guard({
          table: hrCompany,
          column: 'cpfNumber',
          where: eq(hrCompany.id, ctx.companyId),
          require: noManagedEvidence,
          message: LEAVE_SEGMENTS_INCONSISTENT,
        }),
        status === 'approved' && leaveSegmentsApprovalGuard(ctx, old.id),
        status === 'approved' && leaveAttendanceApprovalGuard(ctx, old.id),
        payrollAdoption,
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`exists (select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id} = ${old.id} and ${hrLeaveRequest.companyId} = ${ctx.companyId} and ${hrLeaveRequest.status} = 'pending' and ${hrLeaveRequest.version} = ${input.version} and ${allowed})`,
          message: 'Leave request changed. Refresh before continuing.',
        }),
        q
          .update(hrLeaveRequest)
          .set(values)
          .where(
            and(
              eq(hrLeaveRequest.id, old.id),
              eq(hrLeaveRequest.companyId, ctx.companyId)
            )
          ),
        q.insert(hrTimeline).values(
          auditEvent(ctx, {
            personId: old.personId,
            category: 'time',
            sensitivity: 'leave',
            eventType: `leave.${status}`,
            title: `Leave ${status}`,
            occurredOn: singaporeToday(),
            sourceType: 'leave',
            sourceId: old.id,
            details: {
              leaveType: old.leaveType,
              startOn: old.startOn,
              endOn: old.endOn,
            },
          })
        ),
      ]
    );
    if (
      action === 'cancel' &&
      'idempotencyKey' in input &&
      input.idempotencyKey
    )
      await atomic(() => [permissionGuard(ctx)]);
    return result;
  } catch (error) {
    if (action === 'cancel') {
      const prior = await previousOperation(ctx, 'leave.cancel', input);
      if (prior) {
        await atomic(() => [permissionGuard(ctx)]);
        return prior;
      }
    }
    throw error;
  }
}
