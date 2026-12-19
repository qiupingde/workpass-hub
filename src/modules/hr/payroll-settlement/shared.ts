import { createHash } from 'node:crypto';
import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { PayrollSettlementPeriod } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, HrError } from '../core';
import { current } from '../leave-management/shared';
import { stable } from '../operations/write';

export { current, HrError, stable };
export const id = z.string().min(1).max(100);
export const key = z.string().min(8).max(120);
export const version = z.number().int().positive();
export const reason = z.string().trim().min(1).max(2000);
export const note = z.string().trim().max(2000);
export const date = z.iso
  .date()
  .refine((s) => s >= '2000-01-01' && s <= '2199-12-31');
export const month = z.string().regex(/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/);
export const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const cents = z.number().int().min(0).max(100_000_000);
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const limits = {
  maxPeriodDays: 31,
  maxSources: 1000,
  maxLines: 250,
  maxManualLines: 50,
  maxAbsenceIntervals: 200,
  maxPageSize: 50,
  maxAmountCents: 100_000_000,
};
export const CHANGED =
  'Payroll inputs or sources changed. Preview again before continuing.';
export const NOT_FOUND = 'Payroll record not found.';
export const hash = (v: unknown) =>
  createHash('sha256').update(stable(v)).digest('hex');
export const canReadManagement = (ctx: HrContext) =>
  ctx.permissions.includes('finance.read');
export async function manager(ctx: HrContext, permission = 'payroll.write') {
  await current(ctx);
  assertPermission(ctx, permission);
}
export function payrollGuard(
  ctx: HrContext,
  condition: SQL,
  message = CHANGED
) {
  return guard({
    table: hrCompany,
    column: 'uen',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message,
  });
}
/** Exact collection comparison, including missing rows and same-count replacement. */
export function setCondition(
  table: SQLiteTable,
  where: SQL,
  rows: object[],
  fields?: string[]
): SQL {
  const columns = getTableColumns(table);
  const names = fields ?? [
    'id',
    ...(columns.version ? ['version'] : []),
    ...(columns.status ? ['status'] : []),
  ];
  const captured = JSON.stringify(
    rows.map((r) =>
      names.map((name) => {
        const value = (r as Record<string, unknown>)[name] ?? null;
        return typeof value === 'boolean' ? Number(value) : value;
      })
    )
  );
  return sql`(select count(*) from ${table} where ${where})=${rows.length} and not exists(select json_array(${sql.join(
    names.map((n) => sql`${columns[n]}`),
    sql`,`
  )}) from ${table} where ${where} except select json(value) from json_each(${captured}))`;
}
export function dates(from: string, to: string): string[] {
  date.parse(from);
  date.parse(to);
  const a = Date.parse(`${from}T00:00:00Z`),
    b = Date.parse(`${to}T00:00:00Z`);
  if (b < a || b - a > 366 * 86400000)
    throw new HrError('Invalid payroll date range.');
  return Array.from({ length: (b - a) / 86400000 + 1 }, (_, i) =>
    new Date(a + i * 86400000).toISOString().slice(0, 10)
  );
}
export const addDay = (value: string, n = 1) =>
  new Date(Date.parse(`${value}T00:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);
export function period(
  value: unknown,
  timezone: string
): PayrollSettlementPeriod {
  const key = month.parse(value),
    startOn = `${key}-01`;
  const d = new Date(`${startOn}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { key, startOn, endOn: d.toISOString().slice(0, 10), timezone };
}
export async function personRow(ctx: HrContext, value: unknown) {
  const [p] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, id.parse(value))
      )
    );
  if (!p) throw new HrError('Payroll employee not found.', 404);
  return p;
}
export async function payrollRow(ctx: HrContext, value: unknown) {
  const [p] = await db()
    .select()
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.id, id.parse(value))
      )
    );
  if (!p) throw new HrError(NOT_FOUND, 404);
  return p;
}
export function boundedJson(value: unknown, maximum = 1_800_000) {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, 'utf8') > maximum)
    throw new HrError(
      'Payroll output exceeds the supported capacity. Reduce the source set.',
      422
    );
  return json;
}
export type PayrollRow = typeof hrPayroll.$inferSelect;
