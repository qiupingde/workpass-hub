import { createHash } from 'node:crypto';
import { noticeSessionGuard } from '@/server/hr/notice-session';
import { and, eq, gt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import {
  hrProjectCostGroup as groups,
  hrProjectCostJob as jobs,
  hrProjectCostProjectGroup as links,
  hrProjectCostProject as projects,
} from '@/config/db/hr-project-cost-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import {
  readTeamTranslations,
  teamTranslationsSchema,
} from '@/lib/hr-team-translations';

import { auditLogValues } from '../core/audit';
import { HrError, permissionGuard } from '../core/context';
import { organizationManager } from '../organization/shared';

const id = z.string().trim().min(1).max(100);
const common = {
  id: id.optional(),
  version: z.number().int().nonnegative(),
  status: z.enum(['active', 'archived']),
  idempotencyKey: z.string().min(8).max(120),
};
const naming = {
  code: z.string().regex(/^[A-Z0-9_-]{1,64}$/),
  name: z.string().trim().min(1).max(120),
  nameTranslations: teamTranslationsSchema.optional(),
};
const input = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('project'), ...common, ...naming }).strict(),
    z.object({ kind: z.literal('group'), ...common, ...naming }).strict(),
    z
      .object({
        kind: z.literal('link'),
        ...common,
        projectId: id,
        groupId: id,
      })
      .strict(),
    z
      .object({
        kind: z.literal('job'),
        ...common,
        ...naming,
        projectGroupId: id,
      })
      .strict(),
  ])
  .refine((v) => !!v.id === v.version > 0, 'Record version is required.');
const tables = {
  project: projects,
  group: groups,
  link: links,
  job: jobs,
} as const;
const changed = 'Project catalog changed. Refresh and try again.';
const publicRow = (row: any) => {
  const { nameTranslationsJson, ...rest } = row;
  return nameTranslationsJson === undefined
    ? rest
    : { ...rest, nameTranslations: readTeamTranslations(nameTranslationsJson) };
};

/** Administrative catalog only. It does not make time or payroll allocations. */
export async function listProjectCostCatalog(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await organizationManager(ctx);
  const p = z
    .object({
      kind: z.enum(['project', 'group', 'link', 'job']),
      parentId: id.optional(),
      after: id.optional(),
      limit: z.number().int().min(1).max(100).default(50),
    })
    .strict()
    .parse(raw);
  if (p.parentId && !['link', 'job'].includes(p.kind))
    throw new HrError('Invalid project catalog filter.');
  const t: any = tables[p.kind];
  const rows = await db()
    .select()
    .from(t)
    .where(
      and(
        eq(t.companyId, fresh.companyId),
        p.after ? gt(t.id, p.after) : undefined,
        p.parentId
          ? eq(p.kind === 'link' ? t.projectId : t.projectGroupId, p.parentId)
          : undefined
      )
    )
    .orderBy(t.id)
    .limit(p.limit + 1);
  await atomic(() => [
    permissionGuard(fresh),
    noticeSessionGuard(fresh, sessionId),
  ]);
  const page = rows.slice(0, p.limit);
  return {
    items: page.map(publicRow),
    nextCursor: rows.length > p.limit ? page.at(-1).id : null,
  };
}

/** Identities and parents are immutable; archive instead of deleting historical references. */
export async function saveProjectCostCatalog(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await organizationManager(ctx);
  const p = input.parse(raw),
    { idempotencyKey, ...body } = p,
    action = 'project-cost.catalog.save';
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, fresh.companyId),
        eq(hrOperationReceipt.requestKey, idempotencyKey)
      )
    );
  if (receipt) {
    if (
      receipt.actorId !== fresh.userId ||
      receipt.action !== action ||
      receipt.fingerprint !== fingerprint
    )
      throw new HrError(
        'Idempotency key already used for a different request',
        409
      );
    await atomic(() => [
      permissionGuard(fresh),
      noticeSessionGuard(fresh, sessionId),
    ]);
    return JSON.parse(receipt.resultJson) as { id: string; version: number };
  }
  const t: any = tables[p.kind];
  const [old] = p.id
    ? await db()
        .select()
        .from(t)
        .where(and(eq(t.companyId, fresh.companyId), eq(t.id, p.id)))
        .limit(1)
    : [];
  if (p.id && !old) throw new HrError('Project catalog record not found.', 404);
  if ((old?.version ?? 0) !== p.version) throw new HrError(changed, 409);
  if (p.kind === 'link' && !old) {
    const [existing] = await db()
      .select({ id: links.id })
      .from(links)
      .where(
        and(
          eq(links.companyId, fresh.companyId),
          eq(links.projectId, p.projectId),
          eq(links.groupId, p.groupId)
        )
      )
      .limit(1);
    if (existing) {
      // Recheck access before revealing whether this tenant's link exists.
      await atomic(() => [
        permissionGuard(fresh),
        noticeSessionGuard(fresh, sessionId),
      ]);
      throw new HrError('This project and work group are already linked.', 409);
    }
  }
  if (
    old &&
    (('code' in p && p.code !== old.code) ||
      (p.kind === 'link' &&
        (p.projectId !== old.projectId || p.groupId !== old.groupId)) ||
      (p.kind === 'job' && p.projectGroupId !== old.projectGroupId))
  )
    throw new HrError('Project catalog identity cannot be changed.', 409);
  const recordId = old?.id ?? getUuid(),
    now = Date.now();
  const values: any = {
    id: recordId,
    companyId: fresh.companyId,
    status: p.status,
    version: p.version + 1,
    createdAt: old?.createdAt ?? now,
    updatedAt: now,
  };
  if ('code' in p) {
    values.code = p.code;
    values.name = p.name;
    values.nameTranslationsJson =
      p.nameTranslations === undefined
        ? (old?.nameTranslationsJson ?? '{}')
        : JSON.stringify(p.nameTranslations);
  }
  if (p.kind === 'link') {
    values.projectId = p.projectId;
    values.groupId = p.groupId;
  }
  if (p.kind === 'job') values.projectGroupId = p.projectGroupId;
  const guards: SQL[] = [
    p.version === 0
      ? sql`not exists(select 1 from ${t} where ${t.id}=${recordId})`
      : sql`exists(select 1 from ${t} where ${t.companyId}=${fresh.companyId} and ${t.id}=${recordId} and ${t.version}=${p.version})`,
  ];
  if ('code' in p)
    guards.push(
      p.kind === 'job'
        ? sql`not exists(select 1 from ${jobs} where ${jobs.companyId}=${fresh.companyId} and ${jobs.projectGroupId}=${p.projectGroupId} and ${jobs.code}=${p.code} and ${jobs.id}<>${recordId})`
        : sql`not exists(select 1 from ${t} where ${t.companyId}=${fresh.companyId} and ${t.code}=${p.code} and ${t.id}<>${recordId})`
    );
  if (p.kind === 'link') {
    guards.push(
      sql`not exists(select 1 from ${links} where ${links.companyId}=${fresh.companyId} and ${links.projectId}=${p.projectId} and ${links.groupId}=${p.groupId} and ${links.id}<>${recordId})`
    );
    for (const [table, parent] of [
      [projects, p.projectId],
      [groups, p.groupId],
    ] as const)
      guards.push(
        sql`exists(select 1 from ${table} where ${table.companyId}=${fresh.companyId} and ${table.id}=${parent} ${p.status === 'active' ? sql`and ${table.status}='active'` : sql``})`
      );
  }
  if (p.kind === 'job')
    guards.push(
      sql`exists(select 1 from ${links} l join ${projects} p on p.id=l.project_id and p.company_id=l.company_id join ${groups} g on g.id=l.group_id and g.company_id=l.company_id where l.id=${p.projectGroupId} and l.company_id=${fresh.companyId} ${p.status === 'active' ? sql`and l.status='active' and p.status='active' and g.status='active'` : sql``})`
    );
  const result = { id: recordId, version: values.version };
  await atomic((q) => [
    permissionGuard(fresh),
    noticeSessionGuard(fresh, sessionId),
    guard({
      table: hrCompany,
      // Use a different NOT NULL column from permissionGuard so SQLite/D1
      // can identify which guard failed when an atomic batch rolls back.
      column: 'name',
      where: eq(hrCompany.id, fresh.companyId),
      require: and(...guards)!,
      message: changed,
    }),
    old
      ? q
          .update(t)
          .set(values)
          .where(and(eq(t.companyId, fresh.companyId), eq(t.id, recordId)))
      : q.insert(t).values(values),
    q.insert(hrAuditLog).values(
      auditLogValues(fresh, {
        entityType: 'project_cost_catalog',
        entityId: recordId,
        action,
        before: old ?? null,
        after: values,
        sensitivity: 'admin',
      })
    ),
    q.insert(hrOperationReceipt).values({
      id: getUuid(),
      companyId: fresh.companyId,
      actorId: fresh.userId,
      requestKey: idempotencyKey,
      action,
      fingerprint,
      resultJson: JSON.stringify(result),
      createdAt: now,
    }),
  ]);
  return result;
}
