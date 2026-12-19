import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type { PayrollSettlementIntent } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

import { parseRosterSnapshot } from '../leave-management/roster-snapshot';
import type { prepareFrozenRosterPayrollCandidate } from './roster-payroll-source-candidate';
import { HrError, payrollGuard, setCondition } from './shared';

type Span = { date: string; startMinute: number; endMinute: number };
const overlaps = (a: Span, b: Span) =>
  a.date === b.date &&
  a.startMinute < b.endMinute &&
  b.startMinute < a.endMinute;
const valid = (x: any): x is Span =>
  x &&
  typeof x.date === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(x.date) &&
  Number.isFinite(Date.parse(`${x.date}T00:00:00Z`)) &&
  new Date(`${x.date}T00:00:00Z`).toISOString().slice(0, 10) === x.date &&
  Number.isInteger(x.startMinute) &&
  Number.isInteger(x.endMinute) &&
  x.startMinute >= 0 &&
  x.endMinute <= 1440 &&
  x.startMinute < x.endMinute;
/** Compare adopted coverage in both directions; the exact active set is also
 * guarded inside draft/approval transactions to serialize competing windows. */
export async function prepareRosterCoverageAdoption(
  ctx: HrContext,
  intent: PayrollSettlementIntent,
  payrollId: string | undefined,
  candidates: Awaited<ReturnType<typeof prepareFrozenRosterPayrollCandidate>>[]
) {
  const absent: Span[] = intent.absenceDays.flatMap((d) =>
    d.intervals.map((i) => ({ date: d.date, ...i }))
  );
  const roster: Span[] = candidates.flatMap((c) => {
    const business = new Set(c.lines.map((l) => l.businessDate));
    return parseRosterSnapshot(JSON.parse(c.capturedSnapshot).segmentSnapshot)
      .intervals.filter((i) => business.has(i.businessDate))
      .map(({ date, startMinute, endMinute }) => ({
        date,
        startMinute,
        endMinute,
      }));
  });
  if (!absent.length && !roster.length)
    return { issues: [], fingerprint: [], guards: () => [] };
  // Read the complete active set so a corrupted business-date label cannot hide coverage.
  const where = sql`${hrPayrollSourceClaim.companyId}=${ctx.companyId} and ${hrPayrollSourceClaim.personId}=${intent.personId} and ${hrPayrollSourceClaim.payrollId}<>${payrollId ?? ''} and ${hrPayrollSourceClaim.status}='active' and ((${roster.length ? 1 : 0}=1 and ${hrPayrollSourceClaim.sourceKind}='manual_coverage') or (${absent.length ? 1 : 0}=1 and ${hrPayrollSourceClaim.sourceKind}='leave' and (${hrPayrollSourceClaim.groupKey} like 'roster-leave:%' or ${hrPayrollSourceClaim.componentKey} like 'roster-leave:%')))`;
  const claims: Array<typeof hrPayrollSourceClaim.$inferSelect> = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(where)
    .orderBy(hrPayrollSourceClaim.id)
    .limit(5001);
  if (claims.length > 5000)
    throw new HrError(
      'Payroll coverage sources exceed the supported capacity.',
      422
    );
  const issues: Array<{
    code: string;
    severity: 'blocker';
    date: string | null;
    sourceId: string | null;
    lineKey: null;
  }> = [];
  for (const a of absent)
    if (roster.some((r) => overlaps(a, r)))
      issues.push({
        code: 'payroll_roster_absence_conflict',
        severity: 'blocker',
        date: a.date,
        sourceId: null,
        lineKey: null,
      });
  for (const claim of claims) {
    const isRoster = claim.sourceKind === 'leave';
    const targets = isRoster ? absent : roster;
    if (!targets.length) continue;
    let spans: Span[] = [];
    try {
      const snapshot = JSON.parse(claim.snapshotJson);
      spans = isRoster
        ? snapshot.intervals
        : [
            {
              date: claim.actualDate,
              startMinute: snapshot.startMinute,
              endMinute: snapshot.endMinute,
            },
          ];
      if (!Array.isArray(spans) || !spans.length || !spans.every(valid))
        throw new Error('bad coverage');
    } catch {
      issues.push({
        code: 'payroll_roster_coverage_unverifiable',
        severity: 'blocker',
        date: null,
        sourceId: claim.sourceId,
        lineKey: null,
      });
      continue;
    }
    const hit = targets.find((target) =>
      spans.some((s) => overlaps(target, s))
    );
    if (hit)
      issues.push({
        code: 'payroll_roster_absence_conflict',
        severity: 'blocker',
        date: hit.date,
        sourceId: claim.sourceId,
        lineKey: null,
      });
  }
  const relevant = roster.length
    ? claims
    : claims.filter((c) => c.sourceKind === 'leave');
  return {
    issues,
    fingerprint: relevant.map((c) => ({
      id: c.id,
      status: c.status,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      actualDate: c.actualDate,
      groupKey: c.groupKey,
      componentKey: c.componentKey,
      snapshotJson: c.snapshotJson,
    })),
    guards: () => [
      payrollGuard(
        ctx,
        setCondition(hrPayrollSourceClaim, where, claims, [
          'id',
          'status',
          'sourceKind',
          'sourceId',
          'actualDate',
          'groupKey',
          'componentKey',
          'snapshotJson',
        ])
      ),
    ],
  };
}
