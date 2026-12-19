import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployment,
  hrMembership,
  hrPerson,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { user } from '@/config/db/schema';
import {
  canGrantRole,
  HR_ROLES,
  permissionsForRole,
  type HrRole,
} from '@/config/hr/permissions';
import {
  APPLICATION_STATUSES,
  RECORD_KINDS,
  type HrContext,
  type HrWorkspace,
} from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditEvent, auditLogValues } from './audit';
import {
  HrError,
  now,
  permissionGuard,
  requireApplication,
  requirePerson,
  scoped,
} from './context';

export async function relationships(
  ctx: HrContext,
  p: { personId: string; applicationId?: string | null }
) {
  await requirePerson(ctx, p.personId);
  if (p.applicationId)
    await requireApplication(ctx, p.applicationId, p.personId);
}

export function unchanged(old: any, p: any, fields: string[]) {
  if (old)
    for (const field of fields)
      if (old[field] !== p[field])
        throw new HrError(`${field} cannot be reassigned; create a new record`);
}

export function expectedVersion(data: any, old: any) {
  if (old && (!Number.isInteger(data.version) || data.version !== old.version))
    throw new HrError('Record changed. Reload before saving.', 409);
}

export function versionGuard(ctx: HrContext, table: any, old: any) {
  return guard({
    table,
    column: 'id',
    where: table.companyId
      ? and(eq(table.id, old.id), eq(table.companyId, ctx.companyId))
      : eq(table.id, ctx.companyId),
    require: eq(table.version, old.version),
    message: 'Record changed. Reload before saving.',
  });
}

export async function save(
  ctx: HrContext,
  table: any,
  p: any,
  old: any,
  event: any,
  extra?: (q: any, id: string) => AtomicStep[],
  auditMeta?: { action: string; reason: string }
) {
  const t = now(),
    id = old?.id ?? getUuid();
  await atomic((q) => [
    permissionGuard(ctx),
    old && versionGuard(ctx, table, old),
    old
      ? q
          .update(table)
          .set({ ...p, version: old.version + 1, updatedAt: t })
          .where(and(eq(table.id, id), eq(table.companyId, ctx.companyId)))
      : q.insert(table).values({
          ...p,
          id,
          companyId: ctx.companyId,
          version: 1,
          createdAt: t,
          updatedAt: t,
        }),
    ...(extra?.(q, id) ?? []),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId:
          event?.personId || (table === hrPerson ? id : (p.personId ?? null)),
        entityType: event?.sourceType ?? 'site',
        entityId: id,
        action: auditMeta?.action ?? 'record.save',
        before: old,
        after: {
          ...old,
          ...p,
          id,
          companyId: ctx.companyId,
          version: (old?.version ?? 0) + 1,
          createdAt: old?.createdAt ?? t,
          updatedAt: t,
        },
        reason: auditMeta?.reason ?? '',
        sensitivity: event?.sensitivity ?? 'time',
      })
    ),
    event &&
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          ...event,
          personId: event.personId || id,
          sourceId: id,
          details: { before: old ?? null, after: p, ...event.details },
        })
      ),
  ]);
  return scoped(ctx, table, id);
}
