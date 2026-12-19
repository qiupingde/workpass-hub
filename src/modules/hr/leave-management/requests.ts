import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrCompany,
  hrMembership,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrLeaveAttachment } from '@/config/db/hr-leave-attachment-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveBalance,
  hrLeaveCalendar,
  hrLeaveManagedRequest,
  hrLeavePolicy,
  hrLeaveRosterSourceProof,
  hrLeaveSegment,
  hrLeaveTaskReassignment,
  hrLeaveWorkflow,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import type { ManagedLeaveListFields } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  activePersonGuard,
  auditEvent,
  HrError,
  requireActivePerson,
  singaporeToday,
} from '../core';
import { prepareLeaveEmploymentGuard } from '../core/leave-employment';
import {
  assertLeaveAttendanceClear,
  LEAVE_SEGMENTS_INCONSISTENT,
  leaveAttendanceApprovalGuard,
  leaveSegmentsApprovalGuard,
} from '../leave-attendance';
import { accrualSteps } from '../leave-entitlements/accrual';
import {
  prepareFundingTransition,
  reserveFundingSteps,
} from '../leave-entitlements/funding';
import {
  candidateReserveSteps,
  candidateTransitionSteps,
  yearCandidateEnabled,
  type YearCandidateProof,
} from '../leave-entitlements/roster-year-lifecycle-candidate';
import { requireFingerprint } from '../leave-entitlements/shared';
import { write } from '../operations/write';
import {
  leavePayrollClear,
  prepareLeavePayrollAdoption,
} from '../payroll-settlement/leave-adoption';
import { balanceSteps, ledger } from './balances';
import { noOverlappingLeave, prepareRosterOverlapProofs } from './overlap';
import { preparePreview } from './preview';
import { isolatedLeaveReassignmentEnabled } from './reassignment-gate';
import { leaveReplacementHistoryUnchanged } from './reassignment-history-guard';
import { candidateReassignmentReviewScope } from './reassignment-review-scope';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import {
  parseRosterSnapshot,
  rosterSnapshotMatchesSegments,
} from './roster-snapshot';
import {
  readRosterTenantSetting,
  rosterTenantSettingEnforced,
  rosterTenantSettingGuard,
} from './roster-tenant-setting';
import { fullAssignmentScope, managedReviewScope } from './scope';
import {
  applicationInput,
  claim,
  companyGuard,
  current,
  idempotencyKey,
  previous,
} from './shared';
import { resolveLeaveReplacementHistory } from './workflow-reassignment-integrity';
import { workflowMatchForEmployee } from './workflow-rules';
import {
  LEAVE_TASKS_INCONSISTENT,
  leaveApprovalTasksUnchanged,
  validLeaveApprovalTasks,
} from './workflow-task-integrity';

const submitSchema = applicationInput.extend({
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey,
  yearBreakdownFormat: z.literal('v1').optional(),
});
export async function managedSubmit(
  ctx: HrContext,
  raw: unknown,
  internalRosterIntegration = false
): Promise<{ id: string } | undefined> {
  if (internalRosterIntegration && !isolatedRosterIntegrationEnabled())
    throw new HrError('Roster integration is not enabled.', 403);
  await current(ctx);
  const parsed = submitSchema.parse(raw);
  const {
    reason,
    idempotencyKey: _key,
    yearBreakdownFormat,
    ...input
  } = parsed;
  const personId = ctx.personId!;
  const data = { ...parsed, personId };
  if (parsed.unit === 'day') delete (data as any).unit;
  const prior = await previous(ctx, 'leave.submit', data);
  if (prior) {
    const [saved] = await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(
        and(
          eq(hrLeaveManagedRequest.companyId, ctx.companyId),
          eq(hrLeaveManagedRequest.requestId, prior.id)
        )
      )
      .limit(1);
    if (saved && saved.calculationMode !== 'fixed') {
      if (
        saved.calculationMode !== 'roster' ||
        !internalRosterIntegration ||
        !isolatedRosterIntegrationEnabled()
      )
        throw new HrError(
          'Update your client to view this leave request.',
          409
        );
      let valid = false;
      try {
        const [row] = await db()
          .select({ id: hrCompany.id })
          .from(hrCompany)
          .where(
            and(
              eq(hrCompany.id, ctx.companyId),
              rosterSnapshotMatchesSegments(
                ctx.companyId,
                saved.requestId,
                saved.snapshotJson
              )
            )
          )
          .limit(1);
        valid = !!row;
      } catch {
        /* A damaged snapshot cannot be replayed as a valid receipt. */
      }
      if (!valid) throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
    }
    return prior;
  }
  const initial = await preparePreview(ctx, input);
  const p =
    internalRosterIntegration &&
    'definition' in initial &&
    initial.definition?.calculation?.mode === 'roster'
      ? await preparePreview(ctx, input, {
          rosterComparison: true,
          integrationSubmit: true,
        })
      : initial;
  const rosterSource = 'rosterSource' in p ? p.rosterSource : undefined;
  if (p.result.yearBreakdown && yearBreakdownFormat !== 'v1')
    throw new HrError('Update your client to view this leave request.', 409);
  const tenantSetting =
    rosterSource && rosterTenantSettingEnforced()
      ? await readRosterTenantSetting(ctx)
      : undefined;
  if (tenantSetting && !tenantSetting.enabled)
    throw new HrError('Roster leave is disabled for this company.', 409);
  if (!p.result.managed) {
    if (!p.result.canSubmit) throw new HrError(p.result.blockers[0]);
    return undefined;
  }
  if (
    parsed.previewFingerprint
      ? parsed.previewFingerprint !== p.result.previewFingerprint
      : p.personalCalendar?.hasPersonalHistory ||
        !!rosterSource ||
        p.requiresWorkflowFingerprint ||
        p.requiresEligibilityFingerprint
  )
    throw new HrError(
      p.requiresEligibilityFingerprint
        ? 'Applicant details or policy eligibility changed. Preview again before continuing.'
        : p.requiresWorkflowFingerprint
          ? 'Applicant details or workflow changed. Preview again before continuing.'
          : 'Personal calendar changed. Preview again before continuing.',
      409
    );
  if (!p.result.canSubmit) throw new HrError(p.result.blockers[0]);
  await requireActivePerson(ctx, personId);
  const employmentGuard = await prepareLeaveEmploymentGuard(ctx, personId);
  const {
    policy,
    workflow,
    balance,
    lotFunding,
    calendar,
    frozen,
    definition,
  } = p;
  if (
    !policy ||
    !workflow ||
    (!balance && !lotFunding) ||
    !calendar ||
    !frozen ||
    !definition
  )
    throw new HrError(
      'Publish an approval workflow before submitting policy-based leave.'
    );
  if (lotFunding)
    requireFingerprint(
      parsed.fundingFingerprint ?? '',
      lotFunding.projection.fingerprint
    );
  const id = getUuid(),
    now = Date.now(),
    amount = p.result.durationMinutes;
  const yearPlans = 'yearPlans' in p ? p.yearPlans : undefined;
  const yearCandidate: YearCandidateProof | undefined =
    yearPlans && rosterSource && definition.calculation?.yearAttribution
      ? {
          version: 1,
          attribution: definition.calculation.yearAttribution,
          segments: rosterSource.sourceSegments,
          allocations: yearPlans.map(({ year, minutes, plan }) => ({
            year,
            minutes,
            balanceId: plan.id,
          })),
        }
      : undefined;
  const snapshotJson = JSON.stringify({
    ...(yearCandidate ? { yearCandidate } : {}),
    policyRevision: policy.revision,
    workflowRevision: workflow.revision,
    workflowName: p.result.workflowName,
    workflowNameTranslations: p.result.workflowNameTranslations,
    definition,
    segmentSnapshot: rosterSource
      ? rosterSource.sourceSnapshot
      : {
          version: 1,
          intervals: p.result.segments.map(
            ({ date, startMinute, endMinute, chargeMinutes }) => ({
              date,
              startMinute,
              endMinute,
              chargeMinutes,
            })
          ),
        },
    ...(lotFunding
      ? {
          funding: {
            ...lotFunding.projection,
            accountId: lotFunding.accrual.state.accountId,
            allocations: lotFunding.persisted,
          },
        }
      : {}),
    calendar: calendar.definition,
    dayExplanations: p.result.dayExplanations,
    previewFingerprint: p.result.previewFingerprint,
    routeName: p.result.routeName,
    workflowMatch: p.result.workflowMatch,
    applicantFacts: p.resolved?.applicant.facts,
    applicantSourceVersion: p.resolved?.applicant.sourceVersion,
    matchedRoute: p.resolved?.route,
    stages: frozen,
  });
  // Bind the bounded segment array once. A long OR chain exceeds D1's expression
  // depth limit before its parameter limit when requesting all 31 calendar dates.
  // Managed requests must be compared by their actual natural-day segments,
  // even if a future overnight shift extends outside its business-date range.
  // Legacy requests retain their conservative whole-date range semantics.
  const rosterOverlapProofs = await prepareRosterOverlapProofs(
    ctx,
    personId,
    data.startOn,
    data.endOn,
    p.result.segments
  );
  const overlap = noOverlappingLeave(
    ctx,
    personId,
    data.startOn,
    data.endOn,
    p.result.segments,
    rosterOverlapProofs.map((v) => v.id)
  );
  return write(ctx, 'leave.submit', data, { id }, (q) => [
    tenantSetting && rosterTenantSettingGuard(ctx, tenantSetting),
    activePersonGuard(ctx, personId),
    employmentGuard,
    ...(p.personalCalendar?.guards() ?? []),
    ...(p.eligibility?.guards() ?? []),
    ...(p.resolved?.applicant.guards() ?? []),
    ...(p.resolved?.approverGuards ?? []),
    ...(rosterSource?.rosterGuards() ?? []),
    ...rosterOverlapProofs.map((proof) => proof.guard),
    claim(
      ctx,
      hrLeavePolicy,
      policy.id,
      policy.version,
      eq(hrLeavePolicy.isCurrent, true)
    ),
    claim(
      ctx,
      hrLeaveWorkflow,
      workflow.id,
      workflow.version,
      eq(hrLeaveWorkflow.isCurrent, true)
    ),
    companyGuard(
      ctx,
      calendar.version
        ? sql`exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId} and ${hrLeaveCalendar.version}=${calendar.version})`
        : sql`not exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId})`
    ),
    companyGuard(
      ctx,
      overlap,
      'Leave dates overlap an existing pending or approved request.',
      'uen'
    ),
    ...(yearPlans
      ? yearPlans.flatMap(({ plan }) => balanceSteps(ctx, plan, q))
      : balance
        ? balanceSteps(ctx, balance, q)
        : accrualSteps(ctx, lotFunding!.accrual, q)),
    balance &&
      !yearCandidate &&
      balance.definition.quotaMode !== 'unlimited' &&
      !balance.definition.allowNegative &&
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveBalance} where ${hrLeaveBalance.id}=${balance.id} and ${hrLeaveBalance.grantedMinutes}+${hrLeaveBalance.accruedMinutes}+${hrLeaveBalance.adjustedMinutes}-${hrLeaveBalance.usedMinutes}-${hrLeaveBalance.reservedMinutes}>=${amount})`,
        'Insufficient leave balance.',
        'cpfNumber'
      ),
    q.insert(hrLeaveRequest).values({
      id,
      companyId: ctx.companyId,
      personId,
      userId: ctx.userId,
      leaveType: data.leaveType,
      startOn: data.startOn,
      endOn: data.endOn,
      reason,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    }),
    q.insert(hrLeaveManagedRequest).values({
      requestId: id,
      companyId: ctx.companyId,
      policyId: policy.id,
      policyKey: policy.key,
      policyName: definition.name,
      workflowId: workflow.id,
      balanceId: balance?.id ?? null,
      fundingKind: lotFunding ? 'entitlement_lots' : 'legacy_aggregate',
      entitlementAccountId: lotFunding?.accrual.state.accountId ?? null,
      fundingQuantityTicks: lotFunding?.charge.requiredTicks ?? null,
      fundingUnit: lotFunding?.projection.unit ?? null,
      fundingScale: lotFunding?.projection.ticksPerUnit ?? null,
      currentStep: 0,
      stepCount: frozen.length,
      durationMinutes: amount,
      // The public path cannot produce rosterSource, and 0050 blocks roster.
      calculationMode: rosterSource ? 'roster' : 'fixed',
      unit: parsed.unit,
      year: Number(input.startOn.slice(0, 4)),
      snapshotJson,
    }),
    rosterSource &&
      q
        .insert(hrLeaveRosterSourceProof)
        .values({ requestId: id, companyId: ctx.companyId, snapshotJson }),
    ...p.result.segments.map((s, index) =>
      q.insert(hrLeaveSegment).values({
        id: getUuid(),
        requestId: id,
        companyId: ctx.companyId,
        ...s,
        businessDate: rosterSource?.sourceSegments[index]?.businessDate ?? null,
      })
    ),
    rosterSource &&
      companyGuard(
        ctx,
        rosterSnapshotMatchesSegments(ctx.companyId, id, snapshotJson),
        LEAVE_SEGMENTS_INCONSISTENT
      ),
    ...(yearCandidate
      ? candidateReserveSteps(ctx, q, {
          requestId: id,
          personId,
          policyKey: policy.key,
          proof: yearCandidate,
          sourceGuard: rosterSnapshotMatchesSegments(
            ctx.companyId,
            id,
            snapshotJson
          ),
        })
      : []),
    ...frozen.flatMap((stage, stepIndex) =>
      stage.approvers.flatMap((a) => [
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.userId}=${a.userId} and ${hrMembership.active}=1 and (${hrMembership.personId} is null or (${hrMembership.personId}<>${personId} and exists(select 1 from ${hrPerson} where ${hrPerson.id}=${hrMembership.personId} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.status}<>'inactive'))) and ${stage.kind === 'positions' ? sql`exists(select 1 from ${hrPersonOrganization} join ${hrOrganizationUnit} on ${hrOrganizationUnit.id}=${hrPersonOrganization.positionId} and ${hrOrganizationUnit.companyId}=${ctx.companyId} and ${hrOrganizationUnit.active}=1 and ${hrOrganizationUnit.kind}='position' where ${hrPersonOrganization.companyId}=${ctx.companyId} and ${hrPersonOrganization.personId}=${hrMembership.personId} and ${hrOrganizationUnit.id} in (select value from json_each(${JSON.stringify(stage.selector.positionIds)})))` : stage.kind === 'roles' ? sql`${hrMembership.role} in (select value from json_each(${JSON.stringify(stage.selector.roleIds)}))` : stage.kind === 'hr' ? sql`${hrMembership.role} in ('admin','hr')` : stage.kind === 'foreman' ? eq(hrMembership.role, 'foreman') : sql`1`})`,
          'An approval stage has no eligible non-self approver.'
        ),
        stage.kind === 'foreman' &&
          companyGuard(
            ctx,
            sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id}=${id} and ${fullAssignmentScope({ ...ctx, userId: a.userId })})`,
            'Leave is outside your assigned dates or review scope.'
          ),
        q.insert(hrLeaveApprovalTask).values({
          id: getUuid(),
          companyId: ctx.companyId,
          requestId: id,
          stepIndex,
          userId: a.userId,
          userName: a.name,
          selectorKind: stage.kind,
        }),
      ])
    ),
    ...(lotFunding ? reserveFundingSteps(ctx, lotFunding, id, q, false) : []),
    balance &&
      !yearCandidate &&
      q
        .update(hrLeaveBalance)
        .set({
          reservedMinutes: sql`${hrLeaveBalance.reservedMinutes}+${amount}`,
          version: sql`${hrLeaveBalance.version}+1`,
          updatedAt: now,
        })
        .where(eq(hrLeaveBalance.id, balance.id)),
    balance &&
      !yearCandidate &&
      ledger(
        ctx,
        q,
        balance.id,
        `reserve:${id}`,
        'reserve',
        amount,
        'Leave submitted',
        id
      ),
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
          durationMinutes: amount,
          policyId: policy.id,
          workflowId: workflow.id,
          policyRevision: policy.revision,
          workflowRevision: workflow.revision,
        },
      })
    ),
  ]);
}
export async function prepareManagedDecision(
  ctx: HrContext,
  action: 'cancel' | 'review',
  input: {
    id: string;
    version: number;
    decision?: 'approved' | 'rejected';
    reason?: string;
  },
  old: typeof hrLeaveRequest.$inferSelect,
  sourcePosting?: { id: string; correctionId: string; payrollId: string },
  rosterV2 = false,
  candidateReassignment = false
): Promise<{ build: (q: ReturnType<typeof db>) => AtomicStep[] } | undefined> {
  if (candidateReassignment && !isolatedLeaveReassignmentEnabled())
    throw new HrError('Leave reassignment test gate is closed.', 403);
  await current(ctx);
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.requestId, old.id),
        eq(hrLeaveManagedRequest.companyId, ctx.companyId)
      )
    );
  if (!managed) return undefined;
  if (old.status !== 'pending' || old.version !== input.version)
    throw new HrError('Leave request changed. Refresh before continuing.', 409);
  if (action === 'cancel' && old.personId !== ctx.personId)
    throw new HrError('You may only cancel your own pending leave.', 403);
  if (
    action === 'review' &&
    (old.personId === ctx.personId || old.userId === ctx.userId)
  )
    throw new HrError('You cannot review your own leave request.', 403);
  const allowed =
    action === 'cancel'
      ? eq(hrLeaveRequest.personId, ctx.personId ?? '')
      : candidateReassignment
        ? candidateReassignmentReviewScope(ctx)
        : managedReviewScope(ctx);
  const [eligible] = await db()
    .select({ id: hrLeaveRequest.id })
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.id, old.id),
        allowed
      )
    );
  if (!eligible)
    throw new HrError(
      'Leave is outside your assigned dates or review scope.',
      403
    );
  if (
    managed.calculationMode !== 'fixed' &&
    (managed.calculationMode !== 'roster' ||
      !rosterV2 ||
      !isolatedRosterIntegrationEnabled())
  )
    throw new HrError('Update your client to review this leave request.', 409);
  const allTasks = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.companyId, ctx.companyId),
        eq(hrLeaveApprovalTask.requestId, old.id)
      )
    )
    .limit(candidateReassignment ? 601 : 101);
  let snapshot: any;
  try {
    snapshot = JSON.parse(managed.snapshotJson);
  } catch {
    throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
  }
  // Both review and withdrawal read the frozen current stage. If it is
  // damaged, do not infer its meaning or touch the reservation.
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    Array.isArray(snapshot) ||
    !Array.isArray(snapshot.stages) ||
    !Number.isInteger(managed.currentStep) ||
    managed.currentStep < 0 ||
    !snapshot.stages[managed.currentStep] ||
    !['any', 'all'].includes(snapshot.stages[managed.currentStep].mode)
  )
    throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
  const history: (typeof hrLeaveTaskReassignment.$inferSelect)[] =
    candidateReassignment
      ? await db()
          .select()
          .from(hrLeaveTaskReassignment)
          .where(
            and(
              eq(hrLeaveTaskReassignment.companyId, ctx.companyId),
              eq(hrLeaveTaskReassignment.requestId, old.id)
            )
          )
          .limit(501)
      : [];
  const records = history.map(
    ({
      companyId,
      requestId,
      stepIndex,
      fromTaskId,
      toTaskId,
      actorId,
      reason,
      requestVersion,
    }) => ({
      companyId,
      requestId,
      stepIndex,
      fromTaskId,
      toTaskId,
      actorId,
      reason,
      requestVersion,
    })
  );
  const effective =
    candidateReassignment && action === 'review'
      ? resolveLeaveReplacementHistory({
          companyId: ctx.companyId,
          requestId: old.id,
          stages: snapshot.stages,
          stepCount: managed.stepCount,
          currentStep: managed.currentStep,
          requestVersion: old.version,
          tasks: allTasks,
          replacements: records,
        })
      : allTasks;
  if (
    action === 'review' &&
    (!effective ||
      (!candidateReassignment &&
        !validLeaveApprovalTasks(
          snapshot.stages,
          managed.stepCount,
          managed.currentStep,
          allTasks
        )))
  )
    throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
  const tasks = (effective ?? []).filter(
    (item: any) => item.stepIndex === managed.currentStep
  );
  if (managed.calculationMode === 'roster') {
    try {
      parseRosterSnapshot(snapshot.segmentSnapshot);
    } catch {
      throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
    }
  } else if (managed.calculationMode !== 'fixed') {
    throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
  }
  const frozen =
    managed.calculationMode === 'roster' ||
    snapshot.segmentSnapshot === undefined
      ? undefined
      : z
          .object({
            version: z.literal(1),
            intervals: z
              .array(
                z
                  .object({
                    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                    startMinute: z.number().int().min(0).max(1439),
                    endMinute: z.number().int().min(1).max(1440),
                    chargeMinutes: z.number().int().min(1).max(1440),
                  })
                  .strict()
              )
              .min(1)
              .max(1000),
          })
          .strict()
          .safeParse(snapshot.segmentSnapshot);
  const yearCandidate = snapshot.yearCandidate as
    | YearCandidateProof
    | undefined;
  if (
    yearCandidate &&
    (!yearCandidateEnabled() || managed.calculationMode !== 'roster')
  )
    throw new HrError('Cross-year candidate is unavailable.', 409);
  const stage = snapshot.stages[managed.currentStep];
  const task = tasks.find((t: any) => t.userId === ctx.userId);
  const stepDone =
    action === 'review' &&
    input.decision === 'approved' &&
    (stage.mode === 'any' ||
      tasks.every(
        (t: any) => t.userId === ctx.userId || t.decision === 'approved'
      ));
  const finalApproved =
    stepDone && managed.currentStep === managed.stepCount - 1;
  if (finalApproved && frozen && !frozen.success)
    throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
  if (sourcePosting && !finalApproved)
    throw new HrError('The leave must be at its final approval step.', 409);
  const terminal =
    action === 'cancel' || input.decision === 'rejected' || finalApproved;
  const status =
    action === 'cancel'
      ? 'cancelled'
      : input.decision === 'rejected'
        ? 'rejected'
        : finalApproved
          ? 'approved'
          : 'pending';
  if (
    finalApproved &&
    snapshot.definition?.medicalEvidence?.requiredBeforeFinalApproval
  ) {
    const [proof] = await db()
      .select({ id: hrLeaveAttachment.id })
      .from(hrLeaveAttachment)
      .where(
        and(
          eq(hrLeaveAttachment.companyId, ctx.companyId),
          eq(hrLeaveAttachment.requestId, old.id),
          eq(hrLeaveAttachment.personId, old.personId)
        )
      )
      .limit(1);
    if (!proof)
      throw new HrError(
        'Medical proof is required before final approval.',
        409
      );
  }
  if (finalApproved)
    await assertLeaveAttendanceClear(
      ctx,
      old.id,
      managed.calculationMode === 'roster' && isolatedRosterIntegrationEnabled()
        ? managed.snapshotJson
        : undefined
    );
  const payrollAdoption =
    finalApproved && !sourcePosting
      ? await prepareLeavePayrollAdoption(ctx, old.id)
      : undefined;
  const [balance] = managed.balanceId
    ? await db()
        .select()
        .from(hrLeaveBalance)
        .where(
          and(
            eq(hrLeaveBalance.id, managed.balanceId),
            eq(hrLeaveBalance.companyId, ctx.companyId)
          )
        )
    : [];
  if (!balance && managed.fundingKind !== 'entitlement_lots')
    throw new HrError('Leave balance was not found.');
  if (
    snapshot.definition?.quotaMode === 'unlimited' &&
    (!balance ||
      balance.grantedMinutes !== 0 ||
      balance.accruedMinutes !== 0 ||
      balance.adjustedMinutes !== 0 ||
      balance.closedAt !== null)
  )
    throw new HrError(
      'Unlimited leave usage ledger cannot contain quota grants or transfers.',
      409
    );
  const lotTransition =
    terminal && managed.fundingKind === 'entitlement_lots'
      ? await prepareFundingTransition(
          ctx,
          old.id,
          finalApproved ? 'use' : 'release_reserved'
        )
      : undefined;
  const amount = managed.durationMinutes;
  return {
    build: (q) => [
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id}=${old.id} and ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.status}='pending' and ${hrLeaveRequest.version}=${input.version} and ${allowed})`,
        'Leave request changed. Refresh before continuing.'
      ),
      // The managed row has no version. Bind every decision/funding field to
      // the preflight snapshot on a stable company row so deletion or mutation
      // between reading and committing cannot silently approve a different case.
      guard({
        table: hrCompany,
        column: 'createdAt',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.request_id=${old.id} and m.company_id=${ctx.companyId}
          and m.policy_id=${managed.policyId} and m.policy_key=${managed.policyKey}
          and m.policy_name=${managed.policyName} and m.workflow_id is ${managed.workflowId}
          and m.balance_id is ${managed.balanceId} and m.funding_kind=${managed.fundingKind}
          and m.entitlement_account_id is ${managed.entitlementAccountId}
          and m.funding_quantity_ticks is ${managed.fundingQuantityTicks}
          and m.funding_unit is ${managed.fundingUnit} and m.funding_scale is ${managed.fundingScale}
          and m.current_step=${managed.currentStep} and m.step_count=${managed.stepCount}
          and m.duration_minutes=${managed.durationMinutes} and m.unit=${managed.unit}
          and m.calculation_mode=${managed.calculationMode}
          and m.year=${managed.year} and m.snapshot_json=${managed.snapshotJson})`,
        message: 'Leave request changed. Refresh before continuing.',
      }),
      action === 'review' &&
        companyGuard(
          ctx,
          leaveApprovalTasksUnchanged(ctx.companyId, old.id, allTasks),
          LEAVE_TASKS_INCONSISTENT
        ),
      candidateReassignment &&
        action === 'review' &&
        companyGuard(
          ctx,
          leaveReplacementHistoryUnchanged(ctx.companyId, old.id, history),
          LEAVE_TASKS_INCONSISTENT
        ),
      finalApproved &&
        snapshot.definition?.medicalEvidence?.requiredBeforeFinalApproval &&
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveAttachment} where ${hrLeaveAttachment.companyId}=${ctx.companyId} and ${hrLeaveAttachment.requestId}=${old.id} and ${hrLeaveAttachment.personId}=${old.personId})`,
          'Medical proof is required before final approval.'
        ),
      finalApproved &&
        managed.calculationMode === 'fixed' &&
        leaveSegmentsApprovalGuard(
          ctx,
          old.id,
          frozen?.success ? frozen.data.intervals : undefined
        ),
      finalApproved &&
        managed.calculationMode === 'roster' &&
        companyGuard(
          ctx,
          rosterSnapshotMatchesSegments(
            ctx.companyId,
            old.id,
            managed.snapshotJson
          ),
          LEAVE_SEGMENTS_INCONSISTENT
        ),
      finalApproved && leaveAttendanceApprovalGuard(ctx, old.id),
      sourcePosting &&
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveSourcePosting} where ${hrLeaveSourcePosting.id}=${sourcePosting.id} and ${hrLeaveSourcePosting.companyId}=${ctx.companyId} and ${hrLeaveSourcePosting.personId}=${old.personId} and ${hrLeaveSourcePosting.requestId}=${old.id} and ${hrLeaveSourcePosting.correctionId}=${sourcePosting.correctionId} and ${hrLeaveSourcePosting.payrollId}=${sourcePosting.payrollId} and ${hrLeaveSourcePosting.reviewerId}=${ctx.userId})`
        ),
      payrollAdoption,
      action === 'review' &&
        q
          .update(hrLeaveApprovalTask)
          .set({
            decision: input.decision!,
            reason: input.reason!,
            decidedAt: Date.now(),
          })
          .where(eq(hrLeaveApprovalTask.id, task!.id)),
      stepDone &&
        !finalApproved &&
        q
          .update(hrLeaveManagedRequest)
          .set({ currentStep: managed.currentStep + 1 })
          .where(eq(hrLeaveManagedRequest.requestId, old.id)),
      terminal &&
        balance &&
        !yearCandidate &&
        claim(
          ctx,
          hrLeaveBalance,
          balance.id,
          balance.version,
          snapshot.definition?.quotaMode === 'unlimited'
            ? sql`${hrLeaveBalance.reservedMinutes}>=${amount} and ${hrLeaveBalance.grantedMinutes}=0 and ${hrLeaveBalance.accruedMinutes}=0 and ${hrLeaveBalance.adjustedMinutes}=0 and ${hrLeaveBalance.closedAt} is null`
            : sql`${hrLeaveBalance.reservedMinutes}>=${amount}`
        ),
      ...(lotTransition ? lotTransition.build(q) : []),
      ...(terminal && yearCandidate
        ? candidateTransitionSteps(ctx, q, {
            requestId: old.id,
            personId: old.personId,
            policyKey: managed.policyKey,
            proof: yearCandidate,
            action: finalApproved ? 'approve' : 'release',
            sourceGuard: rosterSnapshotMatchesSegments(
              ctx.companyId,
              old.id,
              managed.snapshotJson
            ),
            payrollGuard: leavePayrollClear(ctx, old.id),
          })
        : []),

      terminal &&
        balance &&
        !yearCandidate &&
        q
          .update(hrLeaveBalance)
          .set({
            reservedMinutes: sql`${hrLeaveBalance.reservedMinutes}-${amount}`,
            usedMinutes: sql`${hrLeaveBalance.usedMinutes}+${finalApproved ? amount : 0}`,
            version: sql`${hrLeaveBalance.version}+1`,
            updatedAt: Date.now(),
          })
          .where(eq(hrLeaveBalance.id, balance.id)),
      terminal &&
        balance &&
        !yearCandidate &&
        ledger(
          ctx,
          q,
          balance.id,
          `settle:${old.id}`,
          finalApproved ? 'use' : 'release',
          amount,
          action === 'cancel'
            ? 'Applicant withdrew pending leave'
            : input.reason!,
          old.id
        ),
      q
        .update(hrLeaveRequest)
        .set({
          status,
          reviewReason: input.reason ?? '',
          reviewedBy: action === 'review' ? ctx.userId : null,
          reviewedAt: action === 'review' ? Date.now() : null,
          version: old.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(hrLeaveRequest.id, old.id)),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId: old.personId,
          category: 'time',
          sensitivity: 'leave',
          eventType: terminal ? `leave.${status}` : 'leave.stepReviewed',
          title: terminal ? `Leave ${status}` : 'Leave stage reviewed',
          occurredOn: singaporeToday(),
          sourceType: 'leave',
          sourceId: old.id,
          details: {
            stage: managed.currentStep + 1,
            decision: input.decision ?? 'cancelled',
            reason: input.reason ?? '',
            durationMinutes: amount,
          },
        })
      ),
    ],
  };
}
export async function managedDecision(
  ctx: HrContext,
  action: 'cancel' | 'review',
  input: {
    id: string;
    version: number;
    decision?: 'approved' | 'rejected';
    reason?: string;
  },
  old: typeof hrLeaveRequest.$inferSelect,
  rosterV2 = false,
  candidateReassignment = false
): Promise<{ id: string } | undefined> {
  const prepared = await prepareManagedDecision(
    ctx,
    action,
    input,
    old,
    undefined,
    rosterV2,
    candidateReassignment
  );
  if (!prepared) return undefined;
  return write(ctx, `leave.${action}`, input, { id: old.id }, prepared.build);
}
export async function managedFields(
  ctx: HrContext,
  ids: string[],
  rosterV2 = false
): Promise<Map<string, ManagedLeaveListFields>> {
  const map = new Map<string, ManagedLeaveListFields>();
  if (!ids.length) return map;
  const rows = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        inArray(hrLeaveManagedRequest.requestId, ids)
      )
    );
  const tasks = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.companyId, ctx.companyId),
        inArray(hrLeaveApprovalTask.requestId, ids)
      )
    );
  const requests = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        inArray(hrLeaveRequest.id, ids)
      )
    );
  for (const r of rows) {
    let s: any;
    try {
      s = JSON.parse(r.snapshotJson);
    } catch {
      s = null;
    }
    const damaged =
      !s ||
      typeof s !== 'object' ||
      Array.isArray(s) ||
      !s.definition ||
      typeof s.definition !== 'object' ||
      Array.isArray(s.definition) ||
      !Array.isArray(s.stages) ||
      s.stages.length === 0 ||
      !Number.isInteger(r.currentStep) ||
      r.currentStep < 0 ||
      !s.stages[r.currentStep] ||
      !['any', 'all'].includes(s.stages[r.currentStep].mode) ||
      s.stages.some(
        (stage: unknown) =>
          !stage || typeof stage !== 'object' || Array.isArray(stage)
      );
    if (damaged) {
      // Never present a damaged roster request as a fixed request to an old client.
      if (r.calculationMode !== 'fixed')
        throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
      map.set(r.requestId, {
        managed: true,
        snapshotIssue: true,
        policyId: r.policyId,
        policyName: r.policyName,
      });
      continue;
    }
    let rosterSegments:
      | ReturnType<typeof parseRosterSnapshot>['intervals']
      | undefined;
    if (r.calculationMode !== 'fixed') {
      if (
        r.calculationMode !== 'roster' ||
        !rosterV2 ||
        !isolatedRosterIntegrationEnabled()
      )
        throw new HrError(
          'Update your client to view this leave request.',
          409
        );
      try {
        rosterSegments = parseRosterSnapshot(s.segmentSnapshot).intervals;
      } catch {
        throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
      }
      const [trusted] = await db()
        .select({ id: hrCompany.id })
        .from(hrCompany)
        .where(
          and(
            eq(hrCompany.id, ctx.companyId),
            rosterSnapshotMatchesSegments(
              ctx.companyId,
              r.requestId,
              r.snapshotJson
            )
          )
        )
        .limit(1);
      if (!trusted) throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
    }
    const request = requests.find((v: any) => v.id === r.requestId);
    const status = request?.status;
    const evidence = s.definition?.medicalEvidence;
    const dueOn =
      evidence && request && evidence.dueDaysAfterStart !== undefined
        ? new Date(
            Date.parse(request.startOn + 'T00:00:00Z') +
              evidence.dueDaysAfterStart * 86400000
          )
            .toISOString()
            .slice(0, 10)
        : undefined;
    map.set(r.requestId, {
      managed: true,
      ...(rosterSegments
        ? { calculationMode: 'roster' as const, segments: rosterSegments }
        : {}),
      ...(evidence
        ? {
            medicalEvidence: {
              requiredBeforeFinalApproval: evidence.requiredBeforeFinalApproval,
              ...(dueOn ? { dueOn } : {}),
            },
          }
        : {}),
      ...(s.workflowMatch
        ? {
            workflowMatch: ctx.permissions.includes('leave.manage')
              ? s.workflowMatch
              : workflowMatchForEmployee(s.workflowMatch),
          }
        : {}),
      ...(s.routeName ? { routeName: s.routeName } : {}),
      ...(s.workflowName
        ? {
            workflowName: s.workflowName,
            workflowNameTranslations: s.workflowNameTranslations,
          }
        : {}),
      ...(s.funding ? { funding: s.funding } : {}),
      ...(s.dayExplanations ? { dayExplanations: s.dayExplanations } : {}),
      policyId: r.policyId,
      policyName: r.policyName,
      policyNameTranslations: s.definition.nameTranslations,
      durationMinutes: r.durationMinutes,
      dailyMinutes: s.definition.dailyMinutes,
      unit: r.unit as any,
      currentStep: r.currentStep + 1,
      stepCount: r.stepCount,
      workflowRevision: s.workflowRevision,
      policyRevision: s.policyRevision,
      stages: s.stages.map((stage: any, index: number) => ({
        index: index + 1,
        name: stage.name,
        nameTranslations: stage.nameTranslations,
        mode: stage.mode,
        status:
          status === 'approved' || index < r.currentStep
            ? 'completed'
            : status === 'rejected' || status === 'cancelled'
              ? 'stopped'
              : index === r.currentStep
                ? 'current'
                : 'waiting',
        approvers: tasks
          .filter(
            (t: any) => t.requestId === r.requestId && t.stepIndex === index
          )
          .map((t: any) => ({
            userId: t.userId,
            name: t.userName,
            decision: t.decision,
            reason: t.reason,
            decidedAt: t.decidedAt ?? undefined,
          })),
      })),
    });
  }
  return map;
}
