import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAuditLog,
  hrCompany,
  hrMembership,
} from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import { session } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '@/lib/crypto';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  getContext,
  HrError,
  permissionGuard,
} from '../core';
import type { FinancialPlan } from '../payroll-adjustments/financial';

export { safeStoredAccountMask } from '@/lib/hr-account-mask';

export async function authorize(ctx: HrContext, permission: string) {
  assertPermission(ctx, permission);
  const current = await getContext(ctx.userId, ctx.companyId);
  if (current.membershipId !== ctx.membershipId || current.role !== ctx.role)
    throw new HrError('Membership changed. Reload and try again.', 403);
  assertPermission(current, permission);
}

export function membershipGuard(ctx: HrContext) {
  // Anchor on the company: deleting a membership cannot turn this into a no-op.
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists (select 1 from ${hrMembership} where ${hrMembership.id} = ${ctx.membershipId} and ${hrMembership.userId} = ${ctx.userId} and ${hrMembership.companyId} = ${ctx.companyId} and ${hrMembership.active} = 1 and ${hrMembership.role} = ${ctx.role})`,
    message: 'Membership changed. Reload and try again.',
  });
}

/** The session ID is accepted only from the authenticated HTTP adapter. */
export function bankSessionGuard(ctx: HrContext, sessionId?: string) {
  if (!sessionId) return false;
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${session} s where s.id=${sessionId} and s.user_id=${ctx.userId} and s.expires_at > unixepoch('now')*1000+999)`,
    message: 'Please sign in.',
  });
}

export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export async function sha256(value: string | Uint8Array) {
  const bytes =
    typeof value === 'string'
      ? new TextEncoder().encode(value)
      : new Uint8Array(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

export async function seal(value: unknown) {
  if (
    !process.env.CONFIG_ENCRYPTION_KEY ||
    process.env.CONFIG_ENCRYPTION_KEY.length < 32
  )
    throw new HrError(
      'Bank export requires CONFIG_ENCRYPTION_KEY with at least 32 characters.'
    );
  const encrypted = await encryptSecret(JSON.stringify(value));
  if (!isEncryptedSecret(encrypted))
    throw new HrError('Bank data encryption is unavailable.');
  return encrypted;
}

export async function open<T>(encrypted: string): Promise<T> {
  if (!isEncryptedSecret(encrypted))
    throw new HrError('Unencrypted bank data is not accepted.');
  const value = await decryptSecret(encrypted);
  if (value === null)
    throw new HrError(
      'Bank data cannot be decrypted. Check the configured encryption key.'
    );
  return JSON.parse(value) as T;
}

/** Keep at least one digit hidden, including very short account numbers. */
export const maskAccount = (account: string) =>
  account.length <= 4 ? '****' : `****${account.slice(-4)}`;

/** Historic frozen rows may have used the previous last-four convention. */
export const accountMaskMatches = (masked: string, account: string) =>
  masked === maskAccount(account) || masked === `****${account.slice(-4)}`;

export const metadata = (ctx: HrContext) => ({
  createdAt: Date.now(),
  updatedAt: Date.now(),
  createdBy: ctx.userId,
  version: 1,
});

export async function scopedRow<T = any>(
  ctx: HrContext,
  table: any,
  id: string
): Promise<T> {
  const [result] = await db()
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.companyId, ctx.companyId)));
  if (!result) throw new HrError('Record not found in this company', 404);
  return result;
}

export function claim(
  ctx: HrContext,
  table: any,
  id: string,
  version: number,
  extra?: ReturnType<typeof sql>
) {
  return guard({
    table,
    column: 'companyId',
    where: and(eq(table.id, id), eq(table.companyId, ctx.companyId)),
    require: and(eq(table.version, version), extra)!,
    message: 'Record changed or is locked. Refresh and try again.',
  });
}

export async function receipt(
  ctx: HrContext,
  action: string,
  key: string,
  fingerprint: string,
  sessionId?: string
): Promise<Record<string, string> | undefined> {
  const [value] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key)
      )
    );
  if (!value) return undefined;
  if (
    value.actorId !== ctx.userId ||
    value.action !== `bankExport.${action}` ||
    value.fingerprint !== fingerprint
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  if (sessionId)
    await atomic(() => [
      permissionGuard(ctx),
      bankSessionGuard(ctx, sessionId),
    ]);
  return JSON.parse(value.resultJson);
}

export async function persist(
  ctx: HrContext,
  action: string,
  key: string,
  fingerprint: string,
  result: Record<string, string>,
  build: (q: any) => AtomicStep[],
  audit: {
    before?: unknown;
    after?: unknown;
    reason?: string;
    personId?: string;
  },
  financial?: FinancialPlan,
  sessionId?: string
) {
  try {
    await atomic((q) => [
      membershipGuard(ctx),
      sessionId ? permissionGuard(ctx) : false,
      bankSessionGuard(ctx, sessionId),
      ...(financial?.before() ?? []),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key,
        action: `bankExport.${action}`,
        fingerprint,
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      ...(financial?.after(q) ?? []),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'bankExport',
          entityId: result.id,
          action: `bankExport.${action}`,
          sensitivity: 'finance',
          ...audit,
        })
      ),
    ]);
  } catch (error) {
    const prior = await receipt(ctx, action, key, fingerprint, sessionId);
    if (prior) return prior;
    throw error;
  }
  return result;
}
