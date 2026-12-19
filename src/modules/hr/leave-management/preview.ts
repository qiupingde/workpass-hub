import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveWorkflow } from '@/config/db/hr-leave-management-schema';
import type {
  LeaveApplicationInput,
  LeaveApprovalStageDto,
  LeavePolicyDefinition,
  LeavePreview,
  LeaveSegmentDto,
  LeaveWorkflowDefinition,
} from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { medicalEvidenceRule } from '@/lib/hr-medical-evidence';

import { noOverlappingLeave, prepareRosterOverlapProofs } from './overlap';
import { HrError } from '../core';
import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { hash } from '../holiday-observances/shared';
import { prepareFunding } from '../leave-entitlements/funding';
import { rosterYearCharges } from '../leave-entitlements/roster-year-charges';
import { yearCandidateEnabled } from '../leave-entitlements/roster-year-lifecycle-candidate';
import { assertLegacyOpen } from '../leave-entitlements/shared';
import { payrollClaimRangeClear } from '../operations/time-adoption';
import { payrollCoverageRangeClear } from '../payroll-windows/protection';
import { balancePlan } from './balances';
import { calendarConfig, publishedPolicies } from './configuration';
import {
  hasKnownEmploymentEndConflict,
  loadLeaveEligibility,
} from './eligibility';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import {
  readRosterTenantSetting,
  rosterTenantSettingEnforced,
} from './roster-tenant-setting';
import { applicationInput, current, minutes } from './shared';
import {
  resolveWorkflow,
  type FrozenWorkflowStage,
} from './workflow-resolution';
import { workflowMatchForEmployee } from './workflow-rules';

export function dates(start: string, end: string) {
  const a = Date.parse(start + 'T00:00:00Z'),
    b = Date.parse(end + 'T00:00:00Z');
  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    b < a ||
    b - a > 30 * 86400000
  )
    throw new HrError('Leave must cover between 1 and 31 calendar dates.');
  return Array.from({ length: (b - a) / 86400000 + 1 }, (_, i) =>
    new Date(a + i * 86400000).toISOString().slice(0, 10)
  );
}
export async function preparePreview(
  ctx: HrContext,
  raw: unknown,
  internal?: { rosterComparison: true; integrationSubmit?: boolean }
) {
  if (internal?.integrationSubmit && !isolatedRosterIntegrationEnabled())
    throw new HrError('Roster integration is not enabled.', 403);
  await current(ctx);
  if (!ctx.personId)
    throw new HrError(
      'Your account is not linked to an employee. Contact HR.',
      403
    );
  const input = applicationInput.parse(raw);
  if (internal?.rosterComparison && input.unit === 'hours')
    throw new HrError('Roster hourly policy semantics are not enabled.', 409);
  const days = dates(input.startOn, input.endOn);
  // Only an advisory flag for the authenticated employee's own dates is
  // returned. Final approval remains protected against later payroll changes.
  const clear = sql`${payrollCoverageRangeClear(ctx, sql`${ctx.personId}`, sql`${input.startOn}`, sql`${input.endOn}`)} and ${payrollClaimRangeClear(ctx, sql`${ctx.personId}`, sql`${input.startOn}`, sql`${input.endOn}`)}`;
  const [protectedPayroll] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(and(eq(hrCompany.id, ctx.companyId), sql`not (${clear})`))
    .limit(1);
  const policies = await publishedPolicies(ctx);
  const result: LeavePreview = {
    managed: policies.length > 0,
    payrollProtected: !!protectedPayroll,
    canSubmit: true,
    blockers: [],
    durationMinutes: 0,
    segments: [],
    stages: [],
  };
  const addCodedBlocker = (code: string, message: string) => {
    (result.blockerCodes ??= []).push({ index: result.blockers.length, code });
    result.blockers.push(message);
  };
  if (!policies.length) {
    if (internal?.rosterComparison)
      throw new HrError('A current published leave policy is required.', 409);
    result.employmentEndConflict = await hasKnownEmploymentEndConflict(
      ctx,
      ctx.personId,
      input.startOn,
      input.endOn
    );
    if (input.policyId || input.unit !== 'day')
      result.blockers.push(
        'Configure a published leave policy before using half-day or hourly leave.'
      );
    result.canSubmit = !result.blockers.length;
    return { result, input };
  }
  const matches = policies.filter((p: any) =>
    input.policyId
      ? p.id === input.policyId
      : (JSON.parse(p.definitionJson) as LeavePolicyDefinition).leaveType ===
        input.leaveType
  );
  if (matches.length !== 1) {
    result.blockers.push(
      'Select one current published policy for this leave type.'
    );
    result.canSubmit = false;
    return { result, input };
  }
  const policy = matches[0],
    definition = JSON.parse(policy.definitionJson) as LeavePolicyDefinition,
    calendar = await calendarConfig(ctx),
    personalCalendar = await loadPersonalCalendar(
      ctx,
      ctx.personId,
      days,
      calendar
    ),
    year = Number(input.startOn.slice(0, 4));
  if (!definition.eligibility?.requireEmployment)
    result.employmentEndConflict = await hasKnownEmploymentEndConflict(
      ctx,
      ctx.personId,
      input.startOn,
      input.endOn
    );
  const eligibility = await loadLeaveEligibility(
    ctx,
    ctx.personId,
    definition.eligibility,
    input.startOn,
    input.endOn
  );
  if (eligibility.reasons.includes('not_in_scope')) {
    result.canSubmit = false;
    result.eligibilityBlockers = [
      { index: result.blockers.length, code: 'not_in_scope' },
    ];
    result.blockers.push('This leave policy does not apply to you.');
    return { result, input, eligibility, requiresEligibilityFingerprint: true };
  }
  for (const code of eligibility.reasons) {
    (result.eligibilityBlockers ??= []).push({
      index: result.blockers.length,
      code,
    });
    result.blockers.push(
      {
        not_in_scope: 'This leave policy does not apply to you.',
        employment_required:
          'Confirmed employment must cover the requested leave dates.',
        waiting_period:
          'The policy waiting period has not been completed for these dates.',
      }[code]
    );
  }
  Object.assign(result, {
    policyId: policy.id,
    ...(definition.medicalEvidence
      ? {
          medicalEvidence: medicalEvidenceRule(
            definition.medicalEvidence,
            input.startOn
          ),
        }
      : {}),
    policyName: definition.name,
    policyNameTranslations: definition.nameTranslations,
    policyRevision: policy.revision,
    dailyMinutes: definition.dailyMinutes,
    year,
  });
  if (
    definition.calculation?.mode === 'roster' &&
    !internal?.rosterComparison
  ) {
    result.blockers.push('Roster-based leave is not enabled for submission.');
    result.canSubmit = false;
    return {
      result,
      input,
      policy,
      definition,
      calendar,
      personalCalendar,
      eligibility,
    };
  }
  if (
    internal?.rosterComparison &&
    input.unit === 'half_day' &&
    (definition.calculation?.halfDay !== 'paid_minutes' || !input.halfDay)
  )
    throw new HrError('Roster half-day policy semantics are not enabled.', 409);
  if (definition.leaveType !== input.leaveType)
    result.blockers.push('Leave type does not match the selected policy.');
  if (!definition.allowedUnits.includes(input.unit))
    result.blockers.push(
      'This policy does not allow the selected application unit.'
    );
  if (
    input.startOn.slice(0, 4) !== input.endOn.slice(0, 4) &&
    !(
      internal?.integrationSubmit &&
      yearCandidateEnabled() &&
      definition.calculation?.yearAttribution
    )
  )
    result.blockers.push(
      'Split leave into separate requests for each calendar year.'
    );
  if (year < 2000 || year > 2199)
    result.blockers.push('Leave year must be between 2000 and 2199.');
  if (input.unit !== 'day' && days.length !== 1)
    result.blockers.push(
      'Half-day and hourly leave must be on one calendar date.'
    );
  if (input.unit === 'half_day' && !input.halfDay)
    result.blockers.push('Choose morning or afternoon.');
  if (input.unit === 'hours' && (!input.startTime || !input.endTime))
    result.blockers.push('Enter both hourly start and end times.');
  result.dayExplanations = [];
  for (const date of days) {
    const personalDay = personalCalendar.days.find((v) => v.date === date)!;
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay() || 7;
    if (personalDay.holiday === null || personalDay.workingOverride === null) {
      result.dayExplanations.push({
        date,
        chargeStatus: 'unknown',
        reasonCodes: personalDay.reasonCodes,
        calendar: personalDay,
      });
      result.blockers.push(
        'Personal calendar sources conflict. Contact HR before submitting leave.'
      );
      continue;
    }
    const working =
      personalDay.workingOverride ||
      (internal?.rosterComparison && definition.calculation?.mode === 'roster'
        ? !personalDay.holiday ||
          definition.calculation.publicHolidays === 'include'
        : !personalDay.holiday && definition.workWeek.includes(weekday));
    result.dayExplanations.push({
      date,
      chargeStatus: working ? 'included' : 'excluded',
      reasonCodes: [
        ...personalDay.reasonCodes,
        working
          ? 'leave_working_day'
          : personalDay.holiday
            ? 'leave_public_holiday_excluded'
            : 'leave_non_working_day_excluded',
      ],
      calendar: personalDay,
    });
    if (!working) continue;
    const dayStart = minutes(definition.dayStartTime),
      dayEnd = dayStart + definition.dailyMinutes;
    let startMinute = dayStart,
      endMinute = dayEnd;
    if (input.unit === 'half_day') {
      if (input.halfDay === 'am')
        endMinute = dayStart + definition.dailyMinutes / 2;
      else startMinute = dayStart + definition.dailyMinutes / 2;
    }
    if (input.unit === 'hours' && input.startTime && input.endTime) {
      startMinute = minutes(input.startTime);
      endMinute = minutes(input.endTime);
      if (
        startMinute < dayStart ||
        endMinute > dayEnd ||
        endMinute <= startMinute
      ) {
        result.blockers.push(
          'Hourly leave must fit inside the configured daily interval.'
        );
        continue;
      }
    }
    result.segments.push({
      date,
      startMinute,
      endMinute,
      chargeMinutes: endMinute - startMinute,
    });
  }
  let rosterSource:
    | Awaited<
        ReturnType<
          typeof import('./roster-source-candidate').prepareRosterLeaveSourceCandidate
        >
      >
    | undefined;
  if (internal?.rosterComparison) {
    // Internal calculation only: the public submit path never supplies this
    // option, and DB constraints reject roster mode until downstream release.
    if (result.dayExplanations.some((d) => d.chargeStatus === 'unknown'))
      throw new HrError(
        'Roster leave requires an unambiguous personal calendar.',
        409
      );
    const { prepareRosterLeaveSourceCandidate } =
      await import('./roster-source-candidate');
    rosterSource = await prepareRosterLeaveSourceCandidate(
      ctx,
      result.dayExplanations.map((d) => ({
        businessDate: d.date,
        eligibility: d.chargeStatus === 'included' ? 'charge' : 'exclude',
      })),
      input.unit === 'half_day'
        ? {
            unit: 'half_day',
            half: input.halfDay === 'am' ? 'first' : 'second',
            split: 'paid_minutes',
          }
        : { unit: 'day' }
    );
    if (
      rosterSource.sourceSegments.some(
        (s) => s.date.slice(0, 4) !== input.startOn.slice(0, 4)
      ) &&
      !(
        internal?.integrationSubmit &&
        yearCandidateEnabled() &&
        definition.calculation?.yearAttribution
      )
    )
      throw new HrError(
        'Roster leave spanning calendar years requires explicit year attribution.',
        409
      );
    result.calculationMode = 'roster';
    result.segments = rosterSource.sourceSegments;
  }
  result.durationMinutes = result.segments.reduce(
    (s, v) => s + v.chargeMinutes,
    0
  );
  if (!result.durationMinutes)
    result.blockers.push(
      'The requested dates contain no chargeable working time.'
    );
  const crossYear =
    !!rosterSource &&
    rosterSource.sourceSegments.some(
      (segment) => segment.date.slice(0, 4) !== input.startOn.slice(0, 4)
    );
  if (
    crossYear &&
    (definition.funding ||
      definition.quotaMode === 'unlimited' ||
      definition.allowNegative)
  )
    throw new HrError(
      'Cross-year candidate requires a limited, non-negative aggregate balance.',
      409
    );
  const lotFunding =
    definition.funding?.kind === 'entitlement_lots'
      ? await prepareFunding(
          ctx,
          policy,
          input,
          result.segments,
          internal?.rosterComparison
            ? { internalRosterMinutes: true }
            : undefined
        )
      : undefined;
  if (!lotFunding) await assertLegacyOpen(ctx, ctx.personId, policy.key);
  const balance = lotFunding
    ? undefined
    : await balancePlan(ctx, ctx.personId, policy, year);
  const yearCharges =
    crossYear && rosterSource && definition.calculation?.yearAttribution
      ? rosterYearCharges(
          definition.calculation.yearAttribution,
          rosterSource.sourceSegments
        )
      : undefined;
  const yearPlans = yearCharges
    ? await Promise.all(
        yearCharges.years.map(async (entry) => ({
          year: entry.year,
          minutes: entry.charge.requiredTicks,
          plan:
            entry.year === year && balance
              ? balance
              : await balancePlan(ctx, ctx.personId!, policy, entry.year),
        }))
      )
    : undefined;
  if (yearPlans?.some((entry) => entry.minutes > entry.plan.available))
    addCodedBlocker(
      'insufficient_year_balance',
      'Insufficient leave balance for a required year.'
    );
  if (lotFunding) {
    result.funding = lotFunding.projection;
    result.blockers.push(...lotFunding.projection.blockers);
  }
  if (definition.quotaMode === 'unlimited') result.quotaMode = 'unlimited';
  else if (balance) result.availableMinutes = balance.available;
  if (yearPlans && balance && definition.quotaMode !== 'unlimited')
    result.yearBreakdown = yearPlans.map(({ year, minutes, plan }) => ({
      year,
      chargeMinutes: minutes,
      availableMinutes: plan.available,
    }));
  if (
    balance &&
    definition.quotaMode !== 'unlimited' &&
    !definition.allowNegative &&
    !yearPlans &&
    result.durationMinutes > balance.available
  )
    if (balance.anchorMissing)
      result.blockers.push(
        'Confirm employment start date before monthly accrual, or grant minutes manually.'
      );
    else if (
      definition.entitlementMode === 'annual' &&
      definition.annualGrantStrategy === 'full_year_coverage' &&
      definition.annualGrantMinutes > 0 &&
      !balance.grantDue &&
      !balance.old?.annualGranted
    )
      result.blockers.push(
        'Annual grant requires employment covering the full year; contact HR about an explicit adjustment.'
      );
    else addCodedBlocker('insufficient_balance', 'Insufficient leave balance.');
  const [workflow] = await db()
    .select()
    .from(hrLeaveWorkflow)
    .where(
      and(
        eq(hrLeaveWorkflow.companyId, ctx.companyId),
        eq(hrLeaveWorkflow.status, 'published'),
        eq(hrLeaveWorkflow.isCurrent, true)
      )
    );
  let frozen: FrozenWorkflowStage[] = [];
  let resolved: Awaited<ReturnType<typeof resolveWorkflow>> | undefined;
  let requiresWorkflowFingerprint = false;
  if (!workflow)
    addCodedBlocker(
      'workflow_not_published',
      'Publish an approval workflow before submitting policy-based leave.'
    );
  else {
    const flow = JSON.parse(workflow.definitionJson) as LeaveWorkflowDefinition;
    requiresWorkflowFingerprint = flow.routes.some(
      (route) =>
        !!route.applicant ||
        route.steps.some((step) =>
          ['roles', 'positions'].includes(step.approvers.kind)
        )
    );
    resolved = await resolveWorkflow(
      ctx,
      flow,
      ctx.personId,
      { leaveType: input.leaveType, durationMinutes: result.durationMinutes },
      days
    );
    frozen = resolved.frozen;
    result.blockers.push(...resolved.result.blockers);
    Object.assign(result, {
      workflowId: workflow.id,
      workflowName: flow.name,
      workflowNameTranslations: flow.nameTranslations,
      workflowRevision: workflow.revision,
      routeName: resolved.result.match?.routeName,
      workflowMatch: resolved.result.match
        ? workflowMatchForEmployee(resolved.result.match)
        : undefined,
    });
  }
  result.stages = frozen.map((s, i) => ({
    index: i + 1,
    name: s.name,
    nameTranslations: s.nameTranslations,
    mode: s.mode,
    status: i === 0 ? 'current' : 'waiting',
    approvers: s.approvers.map((a) => ({ ...a, decision: 'pending' })),
  }));
  if (internal?.rosterComparison && !internal.integrationSubmit)
    result.blockers.push('Roster-based leave is not enabled for submission.');
  result.canSubmit = !result.blockers.length;
  const {
    previewFingerprint: _preview,
    fundingFingerprint: _funding,
    ...request
  } = input;
  result.previewFingerprint = hash({
    companyId: ctx.companyId,
    personId: ctx.personId,
    request,
    personalCalendar: personalCalendar.confirmationFingerprint,
    policy: { id: policy.id, version: policy.version, definition },
    workflow: workflow ? { id: workflow.id, version: workflow.version } : null,
    applicant: resolved?.applicant.facts,
    applicantSourceVersion: resolved?.applicant.sourceVersion,
    eligibilitySource: eligibility.source,
    match: resolved?.result.match,
    stages: frozen.map((stage) => ({
      ...stage,
      approvers: stage.approvers.map((a) => a.userId).sort(),
    })),
    segments: result.segments,
    ...(yearPlans
      ? {
          yearPlans: yearPlans.map(({ year, minutes, plan }) => ({
            year,
            minutes,
            id: plan.old?.id ?? null,
            version: plan.old?.version ?? 0,
            available: plan.available,
          })),
        }
      : {}),
    ...(rosterSource
      ? { rosterSourceFingerprint: rosterSource.fingerprint }
      : {}),
  });
  return {
    result,
    input,
    policy,
    definition,
    calendar,
    personalCalendar,
    balance,
    lotFunding,
    workflow,
    frozen,
    resolved,
    eligibility,
    requiresEligibilityFingerprint: !!definition.eligibility,
    requiresWorkflowFingerprint,
    rosterSource,
    yearPlans,
  };
}

/** Server-internal comparison, intentionally not connected to any API or submit. */
export function prepareRosterPreviewCandidate(ctx: HrContext, raw: unknown) {
  return preparePreview(ctx, raw, { rosterComparison: true });
}
export async function preview(
  ctx: HrContext,
  raw: unknown,
  rosterV2 = false
): Promise<LeavePreview> {
  let initial = await preparePreview(ctx, raw);
  if (
    rosterV2 &&
    isolatedRosterIntegrationEnabled() &&
    'definition' in initial &&
    initial.definition?.calculation?.mode === 'roster'
  ) {
    if (
      rosterTenantSettingEnforced() &&
      !(await readRosterTenantSetting(ctx)).enabled
    )
      throw new HrError('Roster leave is disabled for this company.', 409);
    initial = await preparePreview(ctx, raw, {
      rosterComparison: true,
      integrationSubmit: true,
    });
  }
  const { result, input } = initial;
  if (ctx.personId && result.canSubmit) {
    const proofs = await prepareRosterOverlapProofs(ctx, ctx.personId, input.startOn, input.endOn, result.segments);
    const clear = noOverlappingLeave(ctx, ctx.personId, input.startOn, input.endOn, result.segments, proofs.map(p => p.id));
    const [conflict] = await db().select({ id: hrCompany.id }).from(hrCompany)
      .where(and(eq(hrCompany.id, ctx.companyId), sql`not (${clear})`));
    if (conflict) {
      result.blockers.push('Leave dates overlap an existing pending or approved request.');
      result.canSubmit = false;
    }
  }
  return result;
}
