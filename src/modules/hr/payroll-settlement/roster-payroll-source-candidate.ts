import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveManagedRequest } from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { PayrollSettlementRate } from '@/config/hr/payroll-settlement';

import {
  parseRosterSnapshot,
  rosterSnapshotMatchesSegments,
} from '../leave-management/roster-snapshot';
import { calculateBusinessDateLeaveCandidate } from './roster-payroll-candidate';
import { HrError } from './shared';

/** Internal experiment; never call from production payroll command routes.
 * This guard detects changes after preflight, but cannot prove the captured
 * snapshot was immutable before preflight. The future database immutability
 * and absence-ownership contracts are mandatory before enabling any route. */
export async function prepareFrozenRosterPayrollCandidate(input: {
  gate: 'internal_roster_payroll_v2';
  companyId: string;
  personId: string;
  requestId: string;
  window: { startOn: string; endOn: string };
  rates: Record<string, PayrollSettlementRate>;
  absenceDates: string[];
}) {
  if (input.gate !== 'internal_roster_payroll_v2')
    throw new HrError('Roster payroll candidate is disabled.', 409);
  const [row] = await db()
    .select({ snapshot: hrLeaveManagedRequest.snapshotJson })
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, input.companyId),
        eq(hrLeaveManagedRequest.requestId, input.requestId),
        eq(hrLeaveManagedRequest.calculationMode, 'roster'),
        sql`exists(select 1 from ${hrLeaveRequest} l where l.id=${input.requestId} and l.company_id=${input.companyId} and l.person_id=${input.personId} and l.status='approved')`
      )
    );
  if (!row) throw new HrError('Approved roster leave source not found.', 409);
  const captured = row.snapshot;
  let snapshot: ReturnType<typeof parseRosterSnapshot>;
  try {
    snapshot = parseRosterSnapshot(JSON.parse(captured).segmentSnapshot);
  } catch {
    throw new HrError('Roster leave evidence is invalid.', 409);
  }
  const require = sql`${rosterSnapshotMatchesSegments(input.companyId, input.requestId, captured)} and exists(select 1 from ${hrLeaveRequest} l where l.id=${input.requestId} and l.company_id=${input.companyId} and l.person_id=${input.personId} and l.status='approved')`;
  const [proof] = await db()
    .select({ ok: sql<number>`case when ${require} then 1 else 0 end` })
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, input.companyId),
        eq(hrLeaveManagedRequest.requestId, input.requestId)
      )
    );
  if (Number(proof?.ok) !== 1)
    throw new HrError('Roster leave evidence changed or is incomplete.', 409);
  const lines = calculateBusinessDateLeaveCandidate({
    attribution: 'business_date',
    roundingBasis: 'per_request_business_date',
    window: input.window,
    rates: input.rates,
    absenceDates: input.absenceDates,
    segments: snapshot.intervals.map((s) => ({
      requestId: input.requestId,
      businessDate: s.businessDate,
      actualDate: s.date,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
    })),
  });
  return {
    lines,
    requestId: input.requestId,
    capturedSnapshot: captured,
    sourceFingerprint: snapshot.sourceFingerprint,
    sourceGuard: () =>
      guard({
        table: hrCompany,
        column: 'id',
        where: eq(hrCompany.id, input.companyId),
        require,
        message: 'Roster leave evidence changed. Refresh and review.',
      }),
  };
}
