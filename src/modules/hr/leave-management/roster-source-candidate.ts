import { createHash } from 'node:crypto';

import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, assertPermission, HrError } from '../core';
import { prepareFunding } from '../leave-entitlements/funding';
import {
  cellKey,
  loadRoster,
  resolveCell,
  semantic,
  sourceGuards,
} from '../roster/data';
import { preparePreview } from './preview';
import {
  calculateRosterLeave,
  calculateRosterLeaveWithOrigins,
} from './roster-arithmetic';

/**
 * Internal comparison against the current policy/calendar preview. This is
 * deliberately not a preview API and does not provide submission guards:
 * the existing workflow and balance were computed with fixed policy minutes.
 */
export async function compareRosterWithCurrentPolicy(
  ctx: HrContext,
  raw: unknown
) {
  const fixed = await preparePreview(ctx, raw);
  if (
    !fixed.policy ||
    !fixed.personalCalendar ||
    !fixed.result.previewFingerprint ||
    !fixed.result.dayExplanations
  )
    throw new HrError('A current published leave policy is required.', 409);
  const { input } = fixed;
  if (input.unit === 'half_day')
    throw new HrError('Roster half-day policy is not defined.', 409);
  const minutes = (v: string) =>
    Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  if (input.unit === 'hours' && (!input.startTime || !input.endTime))
    throw new HrError('Enter both hourly start and end times.', 409);
  const selection: Parameters<typeof calculateRosterLeave>[1] =
    input.unit === 'hours'
      ? {
          unit: 'hours',
          startMinute: minutes(input.startTime!),
          endMinute: minutes(input.endTime!),
          basis: 'business_date',
          breakTreatment: 'exclude',
        }
      : { unit: 'day' };
  const roster = await prepareRosterLeaveSourceCandidate(
    ctx,
    fixed.result.dayExplanations.map((d) => ({
      businessDate: d.date,
      eligibility:
        d.chargeStatus === 'included'
          ? 'charge'
          : d.chargeStatus === 'excluded'
            ? 'exclude'
            : 'unknown',
    })),
    selection
  );
  const rosterFunding =
    fixed.definition?.funding?.kind === 'entitlement_lots'
      ? await prepareFunding(ctx, fixed.policy, input, roster.segments, {
          internalRosterMinutes: true,
        })
      : undefined;
  return {
    policyId: fixed.policy.id,
    policyRevision: fixed.policy.revision,
    policyFingerprint: fixed.result.previewFingerprint,
    fixedMinutes: fixed.result.durationMinutes,
    fixedBlockers: fixed.result.blockers,
    rosterMinutes: roster.segments.reduce(
      (sum, segment) => sum + segment.chargeMinutes,
      0
    ),
    rosterSegments: roster.segments,
    rosterFingerprint: roster.fingerprint,
    rosterGuards: roster.rosterGuards,
    ...(rosterFunding ? { rosterFunding: rosterFunding.projection } : {}),
  };
}

/**
 * Internal integration candidate only. Calendar/policy decisions are explicit
 * input, not validated here; no request, entitlement or API consumes this.
 * Its guards protect roster sources only and cannot authorize submission.
 */
export async function prepareRosterLeaveSourceCandidate(
  ctx: HrContext,
  days: Array<{
    businessDate: string;
    eligibility: 'charge' | 'exclude' | 'unknown';
  }>,
  selection: Parameters<typeof calculateRosterLeave>[1]
) {
  const current = await assertCurrentContext(ctx);
  assertPermission(current, 'self.read');
  if (!current.personId) throw new HrError('Employee profile not found.', 403);
  if (!days.length || days.length > 31)
    throw new Error('Invalid requested roster days.');
  const dates = days.map((d) => d.businessDate);
  if (
    new Set(dates).size !== dates.length ||
    dates.some(
      (d) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
        !Number.isFinite(Date.parse(`${d}T00:00:00Z`)) ||
        new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d
    )
  )
    throw new Error('Invalid requested roster days.');
  const sorted = [...dates].sort();
  const span =
    (Date.parse(`${sorted.at(-1)}T00:00:00Z`) -
      Date.parse(`${sorted[0]}T00:00:00Z`)) /
    86400000;
  if (span > 30) throw new Error('Invalid requested roster days.');
  const data = await loadRoster(
    current,
    [current.personId],
    sorted[0]!,
    sorted.at(-1)!
  );
  const cells = days.map(
    (day) => data.cells.get(cellKey(current.personId!, day.businessDate))!
  );
  const sourceSegments = calculateRosterLeaveWithOrigins(
    days.map((day, index) => {
      const resolution = resolveCell(cells[index]!);
      return {
        ...day,
        roster:
          resolution.status === 'scheduled' ? 'selected' : resolution.status,
        rule: resolution.selected?.rule ?? null,
      };
    }),
    selection
  );
  const segments = sourceSegments.map(
    ({ businessDate: _businessDate, ...segment }) => segment
  );
  await assertCurrentContext(current);
  const evidence = {
    companyId: current.companyId,
    personId: current.personId,
    days,
    selection,
    sources: cells.map(semantic),
    segments,
    sourceSegments,
  };
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(evidence))
    .digest('hex');
  return {
    segments,
    sourceSegments,
    fingerprint,
    // Internal contract candidate only. It cannot be submitted while 0050
    // rejects roster mode; a later rollout must enforce immutable mode and
    // this snapshot against persisted segments within the same transaction.
    sourceSnapshot: Object.freeze({
      version: 2 as const,
      source: 'roster' as const,
      sourceFingerprint: fingerprint,
      intervals: Object.freeze(
        sourceSegments.map((segment) => Object.freeze({ ...segment }))
      ),
    }),
    // Must be combined atomically with policy, calendar, identity, balance and
    // request guards before any future write. This module performs no write.
    rosterGuards: () =>
      sourceGuards(current, cells, 'Schedule changed. Refresh and try again.'),
  };
}
