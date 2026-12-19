import { createHash, createHmac } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { envConfigs } from '@/config';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertCurrentContext,
  assertPermission,
  HrError,
  permissionGuard,
} from './context';
import { employeeAccessSessionGuard } from './employee-access-session';

const issuedAction = 'person.employeeLogin.reset.receipt.v1';
const cancelledAction = 'person.employeeLogin.reset.cancelled.v1';
const keySchema = z.string().uuid();
const resultSchema = z
  .object({
    personId: z.string().min(1).max(100),
    employeeNumber: z.string().min(1).max(32),
    requiresPasswordChange: z.boolean(),
  })
  .strict();
export type EmployeeResetReceiptResult = z.infer<typeof resultSchema>;
/** An operation key belongs to the authenticated actor, even on shared devices. */
export function employeeResetStorageKey(userId: string, requestKey: string) {
  return (
    'employee-reset:v1:' +
    createHash('sha256')
      .update(JSON.stringify([userId, requestKey]))
      .digest('hex')
  );
}
export function employeeResetFingerprint(
  personId: string,
  version: number,
  reason: string
) {
  if (!envConfigs.auth_secret)
    throw new HrError('Operation is unavailable.', 503);
  return createHmac('sha256', envConfigs.auth_secret)
    .update(JSON.stringify(['employee-reset-v1', personId, version, reason]))
    .digest('hex');
}
async function authorized(ctx: HrContext) {
  const fresh = await assertCurrentContext(ctx);
  if (fresh.role !== 'admin' && fresh.role !== 'hr')
    throw new HrError('Permission denied.', 403);
  assertPermission(fresh, 'employee_access.issue');
  return fresh;
}
/** No stored password: an absent receipt never proves the original request failed. */
export async function readEmployeeResetReceipt(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx),
    { requestKey } = z.object({ requestKey: keySchema }).strict().parse(raw);
  const storedKey = employeeResetStorageKey(fresh.userId, requestKey);
  const [row] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, fresh.companyId),
        eq(hrOperationReceipt.requestKey, storedKey)
      )
    )
    .limit(1);
  if (
    row &&
    (row.actorId !== fresh.userId ||
      ![issuedAction, cancelledAction].includes(row.action))
  )
    throw new HrError('Operation is unavailable.', 409);
  let result: EmployeeResetReceiptResult | null = null;
  if (row?.action === issuedAction) {
    try {
      result = resultSchema.parse(JSON.parse(row.resultJson));
    } catch {
      throw new HrError('Operation is unavailable.', 409);
    }
  }
  if (
    row?.action === cancelledAction &&
    row.resultJson !== '{"status":"cancelled"}'
  )
    throw new HrError('Operation is unavailable.', 409);
  const snapshot = row
    ? sql`exists(select 1 from ${hrOperationReceipt} r where r.id=${row.id} and r.company_id=${fresh.companyId} and r.actor_id=${fresh.userId} and r.request_key=${storedKey} and r.action=${row.action} and r.fingerprint=${row.fingerprint} and r.result_json=${row.resultJson})`
    : sql`1=1`;
  await atomic(() => [
    permissionGuard(fresh),
    employeeAccessSessionGuard(fresh, sessionId),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, fresh.companyId),
      require: snapshot,
      message: 'Operation changed. Reload and try again.',
    }),
  ]);
  if (!row) return { status: 'unresolved' as const };
  if (row.action === cancelledAction) return { status: 'cancelled' as const };
  return {
    status: 'reset' as const,
    result: result!,
    fingerprint: row.fingerprint,
  };
}
/** Caller places this in the same atomic write as password reset. */
export function employeeResetReceiptInsert(
  q: any,
  ctx: HrContext,
  requestKey: string,
  fingerprint: string,
  result: EmployeeResetReceiptResult
) {
  return q.insert(hrOperationReceipt).values({
    id: getUuid(),
    companyId: ctx.companyId,
    actorId: ctx.userId,
    requestKey: employeeResetStorageKey(ctx.userId, requestKey),
    action: issuedAction,
    fingerprint,
    resultJson: JSON.stringify(resultSchema.parse(result)),
    createdAt: Date.now(),
  });
}
/** Winning the unique receipt key guarantees a delayed original reset cannot commit. */
export async function cancelEmployeeReset(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx),
    { requestKey } = z.object({ requestKey: keySchema }).strict().parse(raw);
  const before = await readEmployeeResetReceipt(
    fresh,
    { requestKey },
    sessionId
  );
  if (before.status !== 'unresolved') return before;
  try {
    await atomic((q) => [
      permissionGuard(fresh),
      employeeAccessSessionGuard(fresh, sessionId),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: fresh.companyId,
        actorId: fresh.userId,
        requestKey: employeeResetStorageKey(fresh.userId, requestKey),
        action: cancelledAction,
        fingerprint: 'cancelled',
        resultJson: '{"status":"cancelled"}',
        createdAt: Date.now(),
      }),
    ]);
  } catch (error) {
    const after = await readEmployeeResetReceipt(
      fresh,
      { requestKey },
      sessionId
    );
    if (after.status === 'unresolved') throw error;
    return after;
  }
  return readEmployeeResetReceipt(fresh, { requestKey }, sessionId);
}
