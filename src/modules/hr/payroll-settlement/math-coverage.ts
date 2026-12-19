import type {
  PayrollCoverageInterval,
  PayrollDeductionCoverageDay,
  PayrollDeductionDayResult,
  PayrollDeductionSlice,
} from '@/config/hr/payroll-calculation';

import { fail, integer } from './math-fractions';

function interval(value: PayrollCoverageInterval) {
  if (!value || typeof value !== 'object') fail('payroll_invalid_interval');
  const start = integer(value.startMinute, 0, 1439),
    end = integer(value.endMinute, 1, 1440);
  if (end <= start) fail('payroll_invalid_interval');
  return { start, end };
}
/** Attribute overlap to approved unpaid leave once; never infer absence from an empty time ledger. */
export function payrollDeductionCoverage(
  days: PayrollDeductionCoverageDay[]
): PayrollDeductionDayResult[] {
  if (!Array.isArray(days) || days.length > 62)
    fail('payroll_coverage_capacity');
  const dates = new Set<string>();
  let totalIntervals = 0;
  return [...days]
    .sort((a, b) => String(a?.date).localeCompare(String(b?.date)))
    .map((day) => {
      if (
        !day ||
        typeof day.date !== 'string' ||
        !/^(20|21)\d{2}-\d{2}-\d{2}$/.test(day.date)
      )
        fail('payroll_invalid_date');
      const timestamp = Date.parse(day.date + 'T00:00:00Z');
      if (
        !Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== day.date ||
        dates.has(day.date)
      )
        fail('payroll_invalid_date');
      dates.add(day.date);
      if (
        !Array.isArray(day.unpaid) ||
        !Array.isArray(day.absence) ||
        day.unpaid.length + day.absence.length > 5000
      )
        fail('payroll_coverage_capacity');
      totalIntervals += day.unpaid.length + day.absence.length;
      if (totalIntervals > 5000) fail('payroll_coverage_capacity');
      const unpaid: Array<string | null> = Array(1440).fill(null),
        absence = new Uint8Array(1440);
      for (const item of day.unpaid) {
        const span = interval(item);
        if (
          typeof item.sourceKey !== 'string' ||
          !item.sourceKey.trim() ||
          item.sourceKey.length > 300
        )
          fail('payroll_invalid_leave_source');
        for (let minute = span.start; minute < span.end; minute++) {
          if (unpaid[minute] !== null && unpaid[minute] !== item.sourceKey)
            fail('payroll_overlapping_unpaid_sources');
          unpaid[minute] = item.sourceKey;
        }
      }
      for (const item of day.absence) {
        const span = interval(item);
        absence.fill(1, span.start, span.end);
      }
      let unpaidMinutes = 0,
        originalAbsenceMinutes = 0,
        absenceMinutes = 0,
        overlapRemovedMinutes = 0;
      const slices: PayrollDeductionSlice[] = [];
      for (let minute = 0; minute < 1440; minute++) {
        const sourceKey = unpaid[minute];
        if (absence[minute]) originalAbsenceMinutes++;
        if (sourceKey !== null) {
          unpaidMinutes++;
          if (absence[minute]) overlapRemovedMinutes++;
        } else if (absence[minute]) absenceMinutes++;
        if (sourceKey === null && !absence[minute]) continue;
        const kind = sourceKey === null ? 'absence' : 'unpaid_leave';
        const last = slices.at(-1);
        if (
          last?.endMinute === minute &&
          last.kind === kind &&
          last.sourceKey === sourceKey
        )
          last.endMinute++;
        else
          slices.push({
            startMinute: minute,
            endMinute: minute + 1,
            kind,
            sourceKey,
          });
      }
      return {
        date: day.date,
        unpaidMinutes,
        originalAbsenceMinutes,
        absenceMinutes,
        overlapRemovedMinutes,
        totalDeductibleMinutes: unpaidMinutes + absenceMinutes,
        slices,
      };
    });
}
