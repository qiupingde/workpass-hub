import { createHash } from 'node:crypto';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAccount as accounts,
  hrLeaveEntitlementCycle as cycles,
  hrLeaveEntitlementLot as lots,
} from '@/config/db/hr-leave-entitlement-schema';
import { hrLeavePolicy } from '@/config/db/hr-leave-management-schema';
import type {
  EntitlementFundingDefinition,
  EntitlementPolicyReference,
} from '@/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, HrError } from '../core';
import { calendarConfig } from '../leave-management/configuration';
import { isolatedRosterIntegrationEnabled } from '../leave-management/roster-integration-gate';
import { current } from '../leave-management/shared';
import { stable } from '../operations/write';

export { HrError, current };
export const id = z.string().min(1).max(100),
  key = z.string().min(8).max(120),
  version = z.number().int().positive(),
  reason = z.string().trim().min(1).max(1000);
export const date = z.iso
  .date()
  .refine(
    (v) => v >= '2000-01-01' && v <= '2199-12-31',
    'Entitlement date is outside the supported range.'
  );
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const limits = {
  pageSize: 20,
  maxPageSize: 50,
  maxLotsPerOperation: 250,
  maxAllocationsPerRequest: 500,
  maxLegacyYears: 200,
  maxAutomaticPeriods: 2400,
};
export const CHANGED =
  'Entitlement funding changed. Preview again before continuing.';
export const CLOSED =
  'This legacy leave policy has been permanently closed for this employee.';
export const hash = (v: unknown) =>
  createHash('sha256').update(stable(v)).digest('hex');
export const canManage = (ctx: HrContext) =>
  ctx.permissions.includes('leave.entitlement');
export async function manager(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'leave.entitlement');
}
export function readPerson(ctx: HrContext, personId: string) {
  if (!canManage(ctx) && ctx.personId !== personId)
    throw new HrError('Entitlement record not found.', 404);
}
export const entitlementGuard = (
  ctx: HrContext,
  condition: SQL,
  message = CHANGED
) =>
  guard({
    table: hrCompany,
    column: 'uen',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message,
  });
export type AccountRow = typeof accounts.$inferSelect;
export type LotRow = typeof lots.$inferSelect;
export type CycleRow = typeof cycles.$inferSelect;
export type PolicyRow = typeof hrLeavePolicy.$inferSelect;
export function funding(policy: PolicyRow): EntitlementFundingDefinition {
  const d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  if (d.funding?.kind !== 'entitlement_lots')
    throw new HrError('Select an entitlement-lot leave policy.');
  return d.funding;
}
export function policyReference(policy: PolicyRow): EntitlementPolicyReference {
  const d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition,
    f = funding(policy);
  return {
    ...(d.calculation?.mode === 'roster'
      ? { calculationMode: 'roster' as const }
      : {}),
    id: policy.id,
    key: policy.key,
    code: policy.code,
    name: d.name,
    ...(d.nameTranslations ? { nameTranslations: d.nameTranslations } : {}),
    revision: policy.revision,
    unit: f.unit,
    ticksPerUnit: f.unit === 'minute' ? 1 : 2,
    entitlementMode: d.entitlementMode,
    funding: f,
  };
}
export function assertPolicyRepresentation(
  policy: PolicyRow,
  rosterV2 = false
) {
  const definition = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  if (definition.calculation && definition.calculation.mode !== 'roster')
    throw new HrError('Leave policy calculation mode is unsupported.', 409);
  if (
    definition.calculation?.mode === 'roster' &&
    !(rosterV2 && isolatedRosterIntegrationEnabled())
  )
    throw new HrError('Update your client to view this leave request.', 409);
}
export async function policyRow(
  ctx: HrContext,
  value: unknown,
  rosterV2 = false
) {
  const [p] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.id, id.parse(value)),
        eq(hrLeavePolicy.status, 'published'),
        eq(hrLeavePolicy.isCurrent, true)
      )
    );
  if (!p)
    throw new HrError('Select a current published entitlement policy.', 404);
  funding(p);
  assertPolicyRepresentation(p, rosterV2);
  return p as PolicyRow;
}
export async function personRow(
  ctx: HrContext,
  value: unknown,
  active = false
) {
  const [p] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, id.parse(value))
      )
    );
  if (!p) throw new HrError('Entitlement employee not found.', 404);
  if (active && p.status !== 'active')
    throw new HrError(
      'Inactive employees cannot receive new entitlement grants.'
    );
  return p as typeof hrPerson.$inferSelect;
}
export async function accountRow(ctx: HrContext, value: unknown) {
  const [a] = await db()
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, ctx.companyId),
        eq(accounts.id, id.parse(value))
      )
    );
  if (!a) throw new HrError('Entitlement account not found.', 404);
  readPerson(ctx, a.personId);
  return a as AccountRow;
}
/** Resolve the current tenant policy after account authorization; never guess
 * the calculation basis from the account's numeric balance. */
export async function accountPolicy(
  ctx: HrContext,
  account: AccountRow,
  rosterV2 = false,
  allowHistorical = false
) {
  const [policy] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.key, account.policyKey),
        eq(hrLeavePolicy.status, 'published'),
        allowHistorical ? undefined : eq(hrLeavePolicy.isCurrent, true)
      )
    )
    .orderBy(desc(hrLeavePolicy.isCurrent), desc(hrLeavePolicy.revision))
    .limit(1);
  if (!policy) throw new HrError('Entitlement policy was not found.', 404);
  assertPolicyRepresentation(policy, rosterV2);
  return policy as PolicyRow;
}
export async function findAccount(
  ctx: HrContext,
  personId: string,
  policyKey: string
) {
  const [a] = await db()
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, ctx.companyId),
        eq(accounts.personId, personId),
        eq(accounts.policyKey, policyKey)
      )
    );
  return a as AccountRow | undefined;
}
export async function clock(ctx: HrContext) {
  const c = await calendarConfig(ctx);
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: c.definition.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return {
    calendar: c,
    today: `${p.find((v) => v.type === 'year')!.value}-${p.find((v) => v.type === 'month')!.value}-${p.find((v) => v.type === 'day')!.value}`,
    timezone: c.definition.timezone,
  };
}
export function policyGuard(ctx: HrContext, p: PolicyRow) {
  return entitlementGuard(
    ctx,
    sql`exists(select 1 from ${hrLeavePolicy} where ${hrLeavePolicy.id}=${p.id} and ${hrLeavePolicy.companyId}=${ctx.companyId} and ${hrLeavePolicy.version}=${p.version} and ${hrLeavePolicy.isCurrent}=1 and ${hrLeavePolicy.status}='published')`
  );
}
export function personGuard(
  ctx: HrContext,
  p: typeof hrPerson.$inferSelect,
  active = false
) {
  return entitlementGuard(
    ctx,
    sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${p.id} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.version}=${p.version} ${active ? sql`and ${hrPerson.status}='active'` : sql``})`
  );
}
export function accountGuard(
  ctx: HrContext,
  a: AccountRow | undefined,
  personId: string,
  policyKey: string
) {
  return entitlementGuard(
    ctx,
    a
      ? sql`exists(select 1 from ${accounts} where ${accounts.id}=${a.id} and ${accounts.companyId}=${ctx.companyId} and ${accounts.version}=${a.version})`
      : sql`not exists(select 1 from ${accounts} where ${accounts.companyId}=${ctx.companyId} and ${accounts.personId}=${personId} and ${accounts.policyKey}=${policyKey})`
  );
}
export function legacyOpenCondition(
  ctx: HrContext,
  personId: string,
  policyKey: string
) {
  return sql`not exists(select 1 from ${accounts} where ${accounts.companyId}=${ctx.companyId} and ${accounts.personId}=${personId} and ${accounts.legacyPolicyKey}=${policyKey})`;
}
export async function assertLegacyOpen(
  ctx: HrContext,
  personId: string,
  policyKey: string
) {
  const [a] = await db()
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, ctx.companyId),
        eq(accounts.personId, personId),
        eq(accounts.legacyPolicyKey, policyKey)
      )
    );
  if (a) throw new HrError(CLOSED, 409);
}
export function requireFingerprint(expected: string, actual: string) {
  if (expected !== actual) throw new HrError(CHANGED, 409);
}
export function pageResult<T>(
  items: T[],
  total: number,
  p: { page: number; pageSize: number }
) {
  return { items, total, ...p };
}
