import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';

export const idSchema = z.string().min(1).max(100);

export const day = z.iso.date();

export const version = z.number().int().positive();

export const cents = z.number().int().min(0).max(100_000_000);

export const positiveCents = cents.refine(
  (n) => n > 0,
  'Amount must be positive'
);

export const note = z.string().trim().max(4000);

export const requiredNote = note.refine(
  (v) => v.length > 0,
  'A reason is required'
);

export const method = z.enum(['bank', 'cash', 'paynow', 'other']);

export const requestKey = z.string().min(8).max(120);

export const payrollLines = z
  .array(
    z.object({
      type: z.enum(['earning', 'deduction']),
      label: z.string().trim().min(1).max(200),
      labelTranslations: teamTranslationsSchema.optional(),
      amountCents: cents,
    })
  )
  .min(1)
  .max(100);

export const identity = z.object({ id: idSchema, version });

export const paymentInput = {
  method,
  reference: z.string().trim().max(200).default(''),
  idempotencyKey: requestKey,
};

export type Data = Record<string, unknown>;

export function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function meta(ctx: HrContext) {
  return {
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    createdBy: ctx.userId,
  };
}

export function changed(table: { version: unknown }) {
  return { updatedAt: Date.now(), version: sql`${table.version} + 1` };
}

export async function row<T = any>(
  ctx: HrContext,
  table: any,
  id: string
): Promise<T> {
  const [value] = await db()
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.companyId, ctx.companyId)));
  if (!value) throw new Error('Record not found in this company');
  return value;
}

export function claim(
  ctx: HrContext,
  table: any,
  id: string,
  expectedVersion: number,
  extra?: SQL
): AtomicStep {
  return guard({
    table,
    column: 'companyId',
    where: and(eq(table.id, id), eq(table.companyId, ctx.companyId)),
    require: and(eq(table.version, expectedVersion), extra)!,
    message: 'Record changed or is locked. Refresh and try again.',
  });
}

export function event(
  ctx: HrContext,
  personId: string,
  action: string,
  title: string,
  sourceType: string,
  sourceId: string,
  occurredOn: string,
  details: Data = {}
) {
  const category = action.startsWith('time.') ? 'time' : 'finance';
  return auditEvent(ctx, {
    personId,
    category,
    eventType: action,
    title,
    sourceType,
    sourceId,
    occurredOn,
    details,
    sensitivity: category,
  });
}
