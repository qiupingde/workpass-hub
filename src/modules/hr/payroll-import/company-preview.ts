import { and, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, permissionGuard } from '../core';
import { manager } from '../payroll-settlement/shared';
import { PayrollImportCapacityError } from './capacity-error';
import { parseImportCoverage } from './coverage';
import { matchPayrollEmployees } from './employee-match';
import { importHistorySnapshots } from './history-snapshot';
import { previewPayrollWorkbookCandidates } from './workbook-preview';

/** Both permissions are needed before returning payroll history or identities. */
export async function authorizePayrollImport(ctx: HrContext) {
  await manager(ctx);
  assertPermission(ctx, 'finance.read');
}

/** Internal, read-only preview. Not an import authorization or a write receipt. */
export async function previewCompanyPayrollWorkbook(
  ctx: HrContext,
  bytes: Uint8Array,
  input: unknown,
  rawCoverage?: unknown
) {
  await authorizePayrollImport(ctx);
  const coverage =
    rawCoverage === undefined ? null : parseImportCoverage(rawCoverage);
  const preview = previewPayrollWorkbookCandidates(bytes, input);
  // Read all tenant identities rather than using SQLite UPPER, which does not
  // implement JavaScript's Unicode case mapping. A truncated snapshot could
  // turn a duplicate into a false unique match, so fail instead of truncating.
  const employees = await db()
    .select({
      id: hrPerson.id,
      companyId: hrPerson.companyId,
      personnelCode: hrPerson.personnelCode,
      status: hrPerson.status,
    })
    .from(hrPerson)
    .where(eq(hrPerson.companyId, ctx.companyId))
    .orderBy(hrPerson.id)
    .limit(100_001);
  if (employees.length > 100_000)
    throw new PayrollImportCapacityError(
      'Company has too many employees for this preview.'
    );
  const employeeMatches = matchPayrollEmployees(
    ctx.companyId,
    preview.rows,
    employees
  );
  const personIds = [
    ...new Set(
      employeeMatches.flatMap((m) => (m.personId ? [m.personId] : []))
    ),
  ];
  const historySnapshot = importHistorySnapshots(ctx.companyId, personIds);
  const [historyBaseline] = await db()
    .select(historySnapshot)
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (
    !historyBaseline ||
    typeof historyBaseline.payroll !== 'string' ||
    typeof historyBaseline.windows !== 'string'
  )
    throw Error('Payroll history snapshot unavailable.');
  if (
    JSON.parse(historyBaseline.payroll).length > 10_000 ||
    JSON.parse(historyBaseline.windows).length > 10_000
  )
    throw new PayrollImportCapacityError(
      'Too many existing payroll records for this preview.'
    );
  const keys = new Map<string, { personId: string; period: string }>();
  for (let i = 0; i < preview.rows.length; i++) {
    const row = preview.rows[i],
      match = employeeMatches[i];
    if (
      match.personId &&
      !row.issues.includes('period') &&
      !row.cellIssues.some((issue) => issue.field === 'period')
    )
      keys.set(JSON.stringify([match.personId, row.period]), {
        personId: match.personId,
        period: row.period,
      });
  }
  const counts = new Map<string, number>();
  const history = new Map<
    string,
    Array<{
      id: string;
      status: string;
      startOn: string | null;
      endOn: string | null;
    }>
  >();
  const uniqueKeys = [...keys.values()];
  for (let i = 0; i < uniqueKeys.length; i += 50) {
    const slice = uniqueKeys.slice(i, i + 50);
    const existing = await db()
      .select({
        id: hrPayroll.id,
        personId: hrPayroll.personId,
        period: hrPayroll.period,
        status: hrPayroll.status,
        startOn: hrPayrollWindow.startOn,
        endOn: hrPayrollWindow.endOn,
      })
      .from(hrPayroll)
      .leftJoin(
        hrPayrollWindow,
        and(
          eq(hrPayroll.windowId, hrPayrollWindow.id),
          eq(hrPayrollWindow.companyId, ctx.companyId),
          eq(hrPayrollWindow.personId, hrPayroll.personId),
          eq(hrPayrollWindow.postingMonth, hrPayroll.period)
        )
      )
      .where(
        and(
          eq(hrPayroll.companyId, ctx.companyId),
          or(
            ...slice.map((k) =>
              and(
                eq(hrPayroll.personId, k.personId),
                eq(hrPayroll.period, k.period)
              )
            )
          )
        )
      )
      .orderBy(hrPayroll.id)
      .limit(1001);
    if (existing.length > 1000)
      throw new PayrollImportCapacityError(
        'Too many existing payroll records for this preview.'
      );
    for (const record of existing) {
      const key = JSON.stringify([record.personId, record.period]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const items = history.get(key) ?? [];
      if (items.length < 10)
        items.push({
          id: record.id,
          status: record.status,
          startOn: record.startOn,
          endOn: record.endOn,
        });
      history.set(key, items);
    }
  }
  const coverageRecords = new Map<
    string,
    Array<{ id: string; status: string; startOn: string; endOn: string }>
  >();
  const coverageCounts = new Map<string, number>();
  const unknownRecords = new Map<
    string,
    Array<{ id: string; status: string; period: string }>
  >();
  const unknownCounts = new Map<string, number>();
  if (coverage) {
    const people = personIds;
    for (let i = 0; i < people.length; i += 50) {
      const ids = people.slice(i, i + 50);
      const windows: Array<{
        id: string;
        personId: string;
        windowPersonId: string;
        windowId: string;
        payrollWindowId: string | null;
        adjustmentCaseId: string | null;
        payrollPeriod: string;
        windowPeriod: string;
        status: string;
        startOn: string;
        endOn: string;
      }> = await db()
        .select({
          id: hrPayroll.id,
          personId: hrPayroll.personId,
          windowPersonId: hrPayrollWindow.personId,
          windowId: hrPayrollWindow.id,
          payrollWindowId: hrPayroll.windowId,
          adjustmentCaseId: hrPayroll.adjustmentCaseId,
          payrollPeriod: hrPayroll.period,
          windowPeriod: hrPayrollWindow.postingMonth,
          status: hrPayroll.status,
          startOn: hrPayrollWindow.startOn,
          endOn: hrPayrollWindow.endOn,
        })
        .from(hrPayrollWindow)
        .innerJoin(
          hrPayroll,
          and(
            eq(hrPayroll.id, hrPayrollWindow.currentPayrollId),
            eq(hrPayroll.companyId, hrPayrollWindow.companyId)
          )
        )
        .where(
          and(
            eq(hrPayrollWindow.companyId, ctx.companyId),
            inArray(hrPayrollWindow.personId, ids),
            lte(hrPayrollWindow.startOn, coverage.endOn),
            gte(hrPayrollWindow.endOn, coverage.startOn),
            ne(hrPayroll.status, 'void')
          )
        )
        .orderBy(hrPayroll.id)
        .limit(1001);
      // A posting month is not evidence of actual coverage, even for old
      // source-month records. Inspect all windowless records for this person.
      const unknown: Array<{
        id: string;
        personId: string;
        status: string;
        period: string;
      }> = await db()
        .select({
          id: hrPayroll.id,
          personId: hrPayroll.personId,
          status: hrPayroll.status,
          period: hrPayroll.period,
        })
        .from(hrPayroll)
        .leftJoin(
          hrPayrollWindow,
          and(
            eq(hrPayrollWindow.id, hrPayroll.windowId),
            eq(hrPayrollWindow.companyId, hrPayroll.companyId),
            eq(hrPayrollWindow.personId, hrPayroll.personId),
            eq(hrPayrollWindow.postingMonth, hrPayroll.period),
            eq(hrPayrollWindow.currentPayrollId, hrPayroll.id)
          )
        )
        .where(
          and(
            eq(hrPayroll.companyId, ctx.companyId),
            inArray(hrPayroll.personId, ids),
            isNull(hrPayrollWindow.id),
            isNull(hrPayroll.adjustmentCaseId),
            ne(hrPayroll.status, 'void')
          )
        )
        .orderBy(hrPayroll.id)
        .limit(1001);
      if (windows.length > 1000 || unknown.length > 1000)
        throw new PayrollImportCapacityError(
          'Too many existing payroll records for this preview.'
        );
      if (
        windows.some(
          (w) =>
            w.personId !== w.windowPersonId ||
            w.windowId !== w.payrollWindowId ||
            w.adjustmentCaseId !== null ||
            w.payrollPeriod !== w.windowPeriod
        )
      )
        throw Error('Payroll window records require reconciliation.');
      for (const record of windows) {
        coverageCounts.set(
          record.personId,
          (coverageCounts.get(record.personId) ?? 0) + 1
        );
        const items = coverageRecords.get(record.personId) ?? [];
        if (items.length < 10)
          items.push({
            id: record.id,
            status: record.status,
            startOn: record.startOn,
            endOn: record.endOn,
          });
        coverageRecords.set(record.personId, items);
      }
      for (const record of unknown) {
        unknownCounts.set(
          record.personId,
          (unknownCounts.get(record.personId) ?? 0) + 1
        );
        const items = unknownRecords.get(record.personId) ?? [];
        if (items.length < 10)
          items.push({
            id: record.id,
            status: record.status,
            period: record.period,
          });
        unknownRecords.set(record.personId, items);
      }
    }
  }
  const matches = employeeMatches.map((match, i) => ({
    ...match,
    // A posting month is not a window: zero here does not rule out overlap.
    existingPostingMonthCount:
      match.personId &&
      keys.has(JSON.stringify([match.personId, preview.rows[i].period]))
        ? (counts.get(
            JSON.stringify([match.personId, preview.rows[i].period])
          ) ?? 0)
        : null,
    existingPayrolls:
      match.personId &&
      keys.has(JSON.stringify([match.personId, preview.rows[i].period]))
        ? (history.get(
            JSON.stringify([match.personId, preview.rows[i].period])
          ) ?? [])
        : [],
    coverageConflictCount:
      coverage && match.personId
        ? (coverageCounts.get(match.personId) ?? 0)
        : null,
    coverageConflicts:
      coverage && match.personId
        ? (coverageRecords.get(match.personId) ?? [])
        : [],
    coverageUnknownCount:
      coverage && match.personId
        ? (unknownCounts.get(match.personId) ?? 0)
        : null,
    coverageUnknownRecords:
      coverage && match.personId
        ? (unknownRecords.get(match.personId) ?? [])
        : [],
  }));
  // Catch revocation or policy changes during the read before returning data.
  await authorizePayrollImport(ctx);
  // Matching uses the complete company snapshot, including duplicates and
  // current status. Do not return it if any of those inputs changed while
  // payroll history was being read.
  const employeeSnapshot = JSON.stringify(
    employees.map(
      (person: { id: string; personnelCode: string; status: string }) => [
        person.id,
        person.personnelCode,
        person.status,
      ]
    )
  );
  await atomic(() => [
    permissionGuard(ctx),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`(select coalesce(json_group_array(json_array(id, personnel_code, status)), '[]') from (select id, personnel_code, status from hr_person where company_id = ${ctx.companyId} order by id)) = ${employeeSnapshot}`,
      message: 'Employee records changed. Reload the payroll import preview.',
    }),
    guard({
      table: hrCompany,
      column: 'uen',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`${historySnapshot.payroll} = ${historyBaseline.payroll} and ${historySnapshot.windows} = ${historyBaseline.windows}`,
      message: 'Payroll history changed. Reload the payroll import preview.',
    }),
  ]);
  return { ...preview, coverage, matches };
}
