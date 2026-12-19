import { getTableColumns, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';

import { db } from '@/core/db';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
  hrPayrollSourceClaim,
} from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { boundedJson } from './shared';
import type { PreparedPayrollSources } from './sources';

/** One JSON binding per bounded chunk; no statement approaches D1's 100-bind limit. */
export function insertJsonRows(
  q: ReturnType<typeof db>,
  table: SQLiteTable,
  rows: Array<Record<string, unknown>>
) {
  const fields = Object.keys(getTableColumns(table));
  const steps = [];
  for (let start = 0; start < rows.length; start += 100) {
    const payload = boundedJson(rows.slice(start, start + 100));
    const selection = Object.fromEntries(
      fields.map((k) => [k, sql`json_extract(value,${`$.${k}`})`.as(k)])
    );
    steps.push(
      q
        .insert(table)
        .select(q.select(selection).from(sql`json_each(${payload})`))
    );
  }
  return steps;
}
export function calculationSteps(
  ctx: HrContext,
  q: ReturnType<typeof db>,
  p: Pick<
    PreparedPayrollSources,
    'base' | 'result' | 'source' | 'sourceFingerprint' | 'intentFingerprint'
  >,
  payrollId: string,
  id: string,
  revision: number,
  options: { input?: unknown } = {}
) {
  const now = Date.now();
  return [
    q.insert(hrPayrollCalculation).values({
      id,
      companyId: ctx.companyId,
      personId: p.base.person.id,
      payrollId,
      revision,
      sourceFingerprint: p.sourceFingerprint,
      intentFingerprint: p.intentFingerprint,
      inputJson: boundedJson(options.input ?? p.base.intent),
      sourceJson: boundedJson(p.source),
      resultJson: boundedJson(p.result),
      createdAt: now,
      createdBy: ctx.userId,
    }),
    ...insertJsonRows(
      q,
      hrPayrollCalculationLine,
      p.result.lines.map((line, ordinal) => ({
        id: getUuid(),
        companyId: ctx.companyId,
        calculationId: id,
        ordinal,
        componentKey: line.key,
        type: line.type,
        category: line.category,
        amountCents: line.amountCents,
        lineJson: JSON.stringify(line),
        sourceKeysJson: JSON.stringify(p.source.lineSources[line.key] ?? []),
      }))
    ),
  ];
}
export function claimSteps(
  ctx: HrContext,
  q: ReturnType<typeof db>,
  p: Pick<PreparedPayrollSources, 'base' | 'source'>,
  payrollId: string,
  calculationId: string
) {
  return insertJsonRows(
    q,
    hrPayrollSourceClaim,
    p.source.claims.map((c) => ({
      id: getUuid(),
      companyId: ctx.companyId,
      personId: p.base.person.id,
      payrollId,
      calculationId,
      componentKey: c.componentKey,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      sourceVersion: c.sourceVersion,
      actualDate: c.actualDate,
      groupKey: c.groupKey,
      wholeAllocationFingerprint: c.wholeAllocationFingerprint,
      snapshotJson: JSON.stringify(c.snapshot),
      status: 'active',
      createdAt: Date.now(),
      releasedAt: null,
      releasedBy: null,
    }))
  );
}
