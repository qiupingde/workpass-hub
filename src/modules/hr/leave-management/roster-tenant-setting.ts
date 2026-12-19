import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrRosterLeaveFeature } from '@/config/db/hr-roster-feature-schema';
import type { HrContext } from '@/config/hr/types';

import {
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import { leaveHttpSessionGuard } from '../leave-http-session';
import { current } from './shared';

export interface RosterTenantSetting {
  enabled: boolean;
  version: number;
}

/** Explicit opt-in for isolated release-candidate tests, never production. */
export function rosterTenantSettingEnforced(): boolean {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env.HR_ROSTER_LEAVE_TEST_GATE === '1' &&
    process.env.HR_ROSTER_TENANT_SETTING_TEST === '1'
  );
}

/** Internal only until storage release and every downstream consumer are ready.
 * Absence is disabled. The context is always refreshed before reading. */
export async function readRosterTenantSetting(
  ctx: HrContext
): Promise<RosterTenantSetting> {
  await current(ctx);
  const [row] = await db()
    .select()
    .from(hrRosterLeaveFeature)
    .where(eq(hrRosterLeaveFeature.companyId, ctx.companyId))
    .limit(1);
  await current(ctx);
  return row
    ? { enabled: row.enabled, version: row.version }
    : { enabled: false, version: 0 };
}

/** A write must reuse this exact captured version in its atomic batch. */
export function rosterTenantSettingGuard(
  ctx: HrContext,
  expected: RosterTenantSetting
) {
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require:
      expected.version === 0
        ? sql`not exists(select 1 from ${hrRosterLeaveFeature} where ${hrRosterLeaveFeature.companyId}=${ctx.companyId})`
        : sql`exists(select 1 from ${hrRosterLeaveFeature} where ${hrRosterLeaveFeature.companyId}=${ctx.companyId} and ${hrRosterLeaveFeature.version}=${expected.version} and ${hrRosterLeaveFeature.enabled}=${expected.enabled ? 1 : 0})`,
    message: 'Roster leave configuration changed. Refresh and try again.',
  });
}

/** Optimistic, permission-guarded configuration write. Not exposed by HTTP. */
export async function saveRosterTenantSetting(
  ctx: HrContext,
  raw: unknown
): Promise<RosterTenantSetting> {
  await current(ctx);
  assertPermission(ctx, 'leave.manage');
  const input = z
    .object({ enabled: z.boolean(), version: z.number().int().min(0) })
    .strict()
    .parse(raw);
  const before = await readRosterTenantSetting(ctx);
  if (before.version !== input.version)
    throw new HrError(
      'Roster leave configuration changed. Refresh and try again.',
      409
    );
  const timestamp = Date.now();
  await atomic((q) => [
    permissionGuard(ctx),
    leaveHttpSessionGuard(ctx),
    rosterTenantSettingGuard(ctx, before),
    before.version === 0
      ? q.insert(hrRosterLeaveFeature).values({
          companyId: ctx.companyId,
          enabled: input.enabled,
          version: 1,
          updatedBy: ctx.userId,
          updatedAt: timestamp,
        })
      : q
          .update(hrRosterLeaveFeature)
          .set({
            enabled: input.enabled,
            version: before.version + 1,
            updatedBy: ctx.userId,
            updatedAt: timestamp,
          })
          .where(
            and(
              eq(hrRosterLeaveFeature.companyId, ctx.companyId),
              eq(hrRosterLeaveFeature.version, before.version)
            )
          ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'rosterLeaveFeature',
        entityId: ctx.companyId,
        action: 'roster_leave.feature.save',
        reason: '',
        sensitivity: 'leave',
        before,
        after: { enabled: input.enabled, version: before.version + 1 },
      })
    ),
  ]);
  return { enabled: input.enabled, version: before.version + 1 };
}
