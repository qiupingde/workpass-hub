import { createHash } from 'node:crypto';
import { eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, HrError } from '../core';
import { current } from '../leave-management/shared';
import { stable } from '../operations/write';

export { current, HrError };
export const id = z.string().min(1).max(100);
export const key = z.string().min(8).max(120);
export const version = z.number().int().positive();
export const reason = z.string().trim().min(1).max(1000);
export const date = z.iso
  .date()
  .refine((v) => v >= '2000-01-01' && v <= '2199-12-31');
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const CHANGED =
  'Personal calendar changed. Preview again before continuing.';
export const hash = (value: unknown) =>
  createHash('sha256').update(stable(value)).digest('hex');
export const canManage = (ctx: HrContext) =>
  ctx.permissions.includes('holiday.manage');
export async function manager(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'holiday.manage');
}
export function readPerson(ctx: HrContext, personId: string) {
  if (
    !canManage(ctx) &&
    (ctx.personId !== personId || !ctx.permissions.includes('self.read'))
  )
    throw new HrError('Personal holiday record not found.', 404);
}
export function holidayGuard(
  ctx: HrContext,
  condition: SQL,
  message = CHANGED
) {
  return guard({
    table: hrCompany,
    column: 'createdAt',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message,
  });
}
export function dateRange(from: unknown, to: unknown, maximum = 31): string[] {
  const first = date.parse(from),
    last = date.parse(to);
  const start = Date.parse(first + 'T00:00:00Z'),
    end = Date.parse(last + 'T00:00:00Z');
  if (end < start || (end - start) / 86400000 >= maximum)
    throw new HrError('Select a supported personal holiday date range.');
  return Array.from({ length: (end - start) / 86400000 + 1 }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10)
  );
}
export const jsonValues = (values: readonly unknown[]) =>
  sql`select value from json_each(${JSON.stringify(values)})`;
