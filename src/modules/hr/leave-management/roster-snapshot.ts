import { sql, type SQL } from 'drizzle-orm';

import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';

import {
  validateYearCandidateProof,
  yearCandidateEnabled,
} from '../leave-entitlements/roster-year-lifecycle-candidate';

type Interval = {
  date: string;
  businessDate: string;
  startMinute: number;
  endMinute: number;
  chargeMinutes: number;
};
export type RosterSnapshot = {
  version: 2;
  source: 'roster';
  sourceFingerprint: string;
  intervals: Interval[];
};

/** Validate a future immutable snapshot before using it in a write guard.
 * A natural day may be the shift business day or its following day only.
 * Cross-year attribution remains disabled until its policy is explicit. */
export function parseRosterSnapshot(value: unknown): RosterSnapshot {
  const s = value as RosterSnapshot;
  if (
    !s ||
    s.version !== 2 ||
    s.source !== 'roster' ||
    !/^[a-f0-9]{64}$/.test(s.sourceFingerprint) ||
    !Array.isArray(s.intervals) ||
    !s.intervals.length ||
    s.intervals.length > 256
  )
    throw new Error('Invalid roster source snapshot.');
  const validDate = (d: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(`${d}T00:00:00Z`)) &&
    new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
  const intervals = s.intervals.map((v) => {
    if (
      !v ||
      !validDate(v.date) ||
      !validDate(v.businessDate) ||
      (!yearCandidateEnabled() &&
        v.date.slice(0, 4) !== v.businessDate.slice(0, 4)) ||
      !Number.isInteger(v.startMinute) ||
      !Number.isInteger(v.endMinute) ||
      !Number.isInteger(v.chargeMinutes) ||
      v.startMinute < 0 ||
      v.endMinute > 1440 ||
      v.endMinute <= v.startMinute ||
      v.chargeMinutes !== v.endMinute - v.startMinute
    )
      throw new Error('Invalid roster source interval.');
    const delta =
      (Date.parse(`${v.date}T00:00:00Z`) -
        Date.parse(`${v.businessDate}T00:00:00Z`)) /
      86400000;
    if (delta !== 0 && delta !== 1)
      throw new Error('Invalid roster business date.');
    return {
      date: v.date,
      businessDate: v.businessDate,
      startMinute: v.startMinute,
      endMinute: v.endMinute,
      chargeMinutes: v.chargeMinutes,
    };
  });
  const sorted = [...intervals].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute
  );
  if (
    sorted.some(
      (v, i) =>
        i > 0 &&
        v.date === sorted[i - 1].date &&
        v.startMinute < sorted[i - 1].endMinute
    )
  )
    throw new Error('Overlapping roster intervals.');
  return {
    version: 2,
    source: 'roster',
    sourceFingerprint: s.sourceFingerprint,
    intervals,
  };
}

/** SQL predicate for a future atomic approval guard. It binds the exact JSON
 * captured at preflight and matches every persisted segment, including the
 * source business date and the immutable proof row. The proof table is only
 * present in the isolated candidate schema; a future reviewed migration must
 * create it and enforce immutability before this predicate can be deployed. */
export function rosterSnapshotMatchesSegments(
  companyId: string,
  requestId: string,
  capturedJson: string
): SQL {
  const document = JSON.parse(capturedJson);
  const snapshot = parseRosterSnapshot(document.segmentSnapshot);
  const crossesYear = snapshot.intervals.some(
    (v) => v.date.slice(0, 4) !== v.businessDate.slice(0, 4)
  );
  if (crossesYear) {
    if (
      !yearCandidateEnabled() ||
      !document.yearCandidate ||
      document.definition?.calculation?.yearAttribution !==
        document.yearCandidate.attribution
    )
      throw new Error('Cross-year roster proof requires frozen attribution.');
    validateYearCandidateProof(document.yearCandidate);
    const attributed = document.yearCandidate.segments.map((v: any) => ({
      date: v.date,
      businessDate: v.businessDate,
      startMinute: v.startMinute,
      endMinute: v.endMinute,
      chargeMinutes: v.chargeMinutes,
    }));
    if (JSON.stringify(attributed) !== JSON.stringify(snapshot.intervals))
      throw new Error(
        'Cross-year roster allocation does not match source proof.'
      );
  }
  const expected = JSON.stringify(snapshot.intervals);
  const total = snapshot.intervals.reduce(
    (sum, item) => sum + item.chargeMinutes,
    0
  );
  return sql`exists (select 1 from ${hrLeaveManagedRequest} m
    where m.company_id=${companyId} and m.request_id=${requestId}
      and m.calculation_mode='roster' and m.snapshot_json=${capturedJson}
      and exists (select 1 from hr_leave_roster_source_proof p where p.request_id=m.request_id and p.company_id=${companyId} and p.snapshot_json=${capturedJson})
      and m.duration_minutes=${total}
      and (select count(*) from ${hrLeaveSegment} s where s.request_id=m.request_id) = ${snapshot.intervals.length}
      and not exists (select 1 from ${hrLeaveSegment} s where s.request_id=m.request_id
        and (s.company_id<>${companyId} or not exists (select 1 from json_each(${expected}) j
          where json_extract(j.value,'$.date')=s.date and json_extract(j.value,'$.businessDate')=s.business_date
            and json_extract(j.value,'$.startMinute')=s.start_minute and json_extract(j.value,'$.endMinute')=s.end_minute
            and json_extract(j.value,'$.chargeMinutes')=s.charge_minutes)))
      and not exists (select 1 from json_each(${expected}) j where not exists
        (select 1 from ${hrLeaveSegment} s where s.request_id=m.request_id and s.company_id=${companyId}
          and json_extract(j.value,'$.date')=s.date and json_extract(j.value,'$.businessDate')=s.business_date
          and json_extract(j.value,'$.startMinute')=s.start_minute and json_extract(j.value,'$.endMinute')=s.end_minute
          and json_extract(j.value,'$.chargeMinutes')=s.charge_minutes)))`;
}
