import { createHmac, randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrApplication,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrPerson,
  hrRecord,
} from '@/config/db/hr-core-schema';
import { hrExpirySnooze } from '@/config/db/hr-notification-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import {
  auditLogValues,
  getContext,
  getWorkspace,
  HrError,
  permissionGuard,
} from '@/modules/hr/core';
import { collectDeadlines, supersededRecordId } from '@/lib/hr-deadlines';

const id = z.string().min(1).max(100);
const reason = z.string().trim().min(1).max(1000);
const requestKey = z
  .string()
  .min(8)
  .max(120)
  .regex(/^[a-zA-Z0-9_-]+$/);
const identitySchema = z
  .object({
    personId: id,
    sourceType: z.enum(['person', 'application', 'record', 'document']),
    sourceId: id,
    deadlineKind: id,
    dueOn: z.iso.date(),
  })
  .strict();
const saveSchema = identitySchema
  .extend({
    version: z.number().int().nonnegative(),
    untilAt: z.number().int().safe(),
    reason,
    idempotencyKey: requestKey,
  })
  .strict();
const restoreSchema = z
  .object({
    id,
    version: z.number().int().positive(),
    reason,
    idempotencyKey: requestKey,
  })
  .strict();

const saveResult = z
  .object({
    id,
    version: z.number().int().positive(),
    untilAt: z.number().int().safe(),
  })
  .strict();
const restoreResult = z
  .object({
    id,
    version: z.number().int().positive(),
    clearedAt: z.number().int().safe(),
  })
  .strict();

function fingerprint(action: string, data: unknown) {
  const secret = process.env.CONFIG_ENCRYPTION_KEY ?? '';
  if (secret.length < 32)
    throw new HrError('Reminder protection is not configured.', 503);
  return createHmac('sha256', secret)
    .update(JSON.stringify(['expiry-snooze-v1', action, data]))
    .digest('hex');
}

async function previous(
  ctx: HrContext,
  action: 'save' | 'restore',
  key: string,
  digest: string
) {
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key)
      )
    );
  if (!receipt) return undefined;
  if (
    receipt.actorId !== ctx.userId ||
    receipt.action !== `expiry.snooze.${action}` ||
    receipt.fingerprint !== digest
  )
    throw new HrError(
      'Idempotency key already used for a different request.',
      409
    );
  let result: z.infer<typeof saveResult> | z.infer<typeof restoreResult>;
  try {
    result = (action === 'save' ? saveResult : restoreResult).parse(
      JSON.parse(receipt.resultJson)
    );
  } catch {
    throw new HrError('Reminder receipt is unavailable.', 409);
  }
  await atomic(() => [
    permissionGuard(ctx),
    guard({
      table: hrCompany,
      column: 'id',
      where: eq(hrCompany.id, ctx.companyId),
      require: and(
        sql`exists(select 1 from ${hrExpirySnooze} where ${hrExpirySnooze.id}=${result.id} and ${hrExpirySnooze.companyId}=${ctx.companyId} and ${hrExpirySnooze.userId}=${ctx.userId})`,
        sql`exists(select 1 from ${hrOperationReceipt} where ${hrOperationReceipt.id}=${receipt.id} and ${hrOperationReceipt.companyId}=${ctx.companyId} and ${hrOperationReceipt.actorId}=${ctx.userId} and ${hrOperationReceipt.requestKey}=${key} and ${hrOperationReceipt.action}=${receipt.action} and ${hrOperationReceipt.fingerprint}=${digest} and ${hrOperationReceipt.resultJson}=${receipt.resultJson})`
      )!,
      message: 'Reminder receipt is unavailable.',
    }),
  ]);
  return result;
}

async function authorized(input: HrContext) {
  const ctx = await getContext(input.userId, input.companyId);
  if (!ctx.permissions.includes('application.read'))
    throw new HrError('Permission denied', 403);
  return ctx;
}

/** Ordered database-side representation of all data affecting this person's
 * deadline projection. It is compared, never returned to the caller. */
function deadlineProjection(companyId: string, personId: string) {
  return sql<string>`json_array(
    (select json_array(p.id,p.version,p.status,p.passport_expiry) from hr_person p where p.company_id=${companyId} and p.id=${personId}),
    (select json_group_array(json_array(a.id,a.version,a.status,a.ipa_expiry,a.permit_expiry,a.issued_on,a.created_at)) from (select * from hr_application where company_id=${companyId} and person_id=${personId} order by id) a),
    (select json_group_array(json_array(r.id,r.version,r.kind,r.end_on,case when json_valid(r.details_json) then case when json_type(r.details_json,'$.supersedesRecordId')='text' then nullif(json_extract(r.details_json,'$.supersedesRecordId'),'') else null end else null end)) from (select * from hr_record where company_id=${companyId} and person_id=${personId} order by id) r),
    (select json_group_array(json_array(d.id,d.version,d.kind,d.expires_on,d.supersedes_id,d.source_type,d.source_id,d.application_id)) from (select * from hr_document where company_id=${companyId} and person_id=${personId} order by id) d)
  )`;
}

async function projectionValue(companyId: string, personId: string) {
  const [row] = await db()
    .select({ value: deadlineProjection(companyId, personId) })
    .from(hrCompany)
    .where(eq(hrCompany.id, companyId));
  if (!row || typeof row.value !== 'string')
    throw new HrError('Reminder not found.', 404);
  if (row.value.length > 200000)
    throw new HrError('Too many related records. Contact support.', 409);
  return row.value;
}

/** Internal preview of current, owner-only snoozes. Not an HTTP endpoint. */
export async function listExpirySnoozes(input: HrContext, cursor?: string) {
  const ctx = await authorized(input);
  if (cursor !== undefined) id.parse(cursor);
  const fetched: (typeof hrExpirySnooze.$inferSelect)[] = await db()
    .select()
    .from(hrExpirySnooze)
    .where(
      and(
        eq(hrExpirySnooze.companyId, ctx.companyId),
        eq(hrExpirySnooze.userId, ctx.userId),
        isNull(hrExpirySnooze.clearedAt),
        gt(hrExpirySnooze.untilAt, Date.now()),
        cursor === undefined ? undefined : gt(hrExpirySnooze.id, cursor)
      )
    )
    .orderBy(hrExpirySnooze.id)
    .limit(51);
  const rows = fetched.slice(0, 50);
  const projections = await Promise.all(
    [...new Set(rows.map((row) => row.personId))].map(async (personId) => ({
      personId,
      value: await projectionValue(ctx.companyId, personId),
    }))
  );
  const workspace = await getWorkspace(ctx, { timeline: 'none', audit: false });
  const deadlines = collectDeadlines(
    workspace.people,
    workspace.applications,
    workspace.records,
    workspace.documents
  );
  const visible = rows.flatMap((row) => {
    const deadline = deadlines.find(
      (d) =>
        d.personId === row.personId &&
        d.source.type === row.sourceType &&
        d.source.id === row.sourceId &&
        d.kind === row.deadlineKind &&
        d.date === row.dueOn
    );
    return deadline ? [{ row, deadline }] : [];
  });
  await atomic(() => [
    permissionGuard(ctx),
    ...projections.map(({ personId, value }) =>
      guard({
        table: hrCompany,
        column: 'id',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`${deadlineProjection(ctx.companyId, personId)}=${value}`,
        message: 'Reminders changed. Reload and try again.',
      })
    ),
    ...visible.map(({ row }) =>
      guard({
        table: hrCompany,
        column: 'id',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${hrExpirySnooze} where ${hrExpirySnooze.id}=${row.id} and ${hrExpirySnooze.companyId}=${ctx.companyId} and ${hrExpirySnooze.userId}=${ctx.userId} and ${hrExpirySnooze.personId}=${row.personId} and ${hrExpirySnooze.sourceType}=${row.sourceType} and ${hrExpirySnooze.sourceId}=${row.sourceId} and ${hrExpirySnooze.deadlineKind}=${row.deadlineKind} and ${hrExpirySnooze.dueOn}=${row.dueOn} and ${hrExpirySnooze.version}=${row.version} and ${hrExpirySnooze.untilAt}=${row.untilAt} and ${hrExpirySnooze.clearedAt} is null and ${hrExpirySnooze.reason}=${row.reason})`,
        message: 'Reminders changed. Reload and try again.',
      })
    ),
  ]);
  const now = Date.now();
  return {
    items: visible
      .filter(({ row }) => row.untilAt > now)
      .map(({ row, deadline }) => ({
        id: row.id,
        version: row.version,
        untilAt: row.untilAt,
        reason: row.reason,
        deadline,
      })),
    nextCursor: fetched.length > 50 ? rows[rows.length - 1]!.id : null,
  };
}

/** Internal foundation: not yet exposed by an HTTP route or used for filtering. */
export async function saveExpirySnooze(input: HrContext, raw: unknown) {
  const ctx = await authorized(input);
  const data = saveSchema.parse(raw);
  const { idempotencyKey, ...payload } = data;
  const digest = fingerprint('save', payload);
  const replay = await previous(ctx, 'save', idempotencyKey, digest);
  if (replay) return saveResult.parse(replay);
  const now = Date.now();
  if (data.untilAt <= now || data.untilAt > now + 365 * 86400000)
    throw new HrError('Choose a future reminder time within one year.', 400);
  const projection = await projectionValue(ctx.companyId, data.personId);
  const workspace = await getWorkspace(ctx, { timeline: 'none', audit: false });
  const deadline = collectDeadlines(
    workspace.people,
    workspace.applications,
    workspace.records,
    workspace.documents
  ).find(
    (row) =>
      row.personId === data.personId &&
      row.kind === data.deadlineKind &&
      row.date === data.dueOn &&
      row.source.type === data.sourceType &&
      row.source.id === data.sourceId
  );
  if (!deadline) {
    const prior = await previous(ctx, 'save', idempotencyKey, digest);
    if (prior) return saveResult.parse(prior);
    throw new HrError('Reminder not found.', 404);
  }
  if ((await projectionValue(ctx.companyId, data.personId)) !== projection)
    throw new HrError('Reminder changed. Reload and try again.', 409);
  const person = workspace.people.find((p) => p.id === data.personId)!;
  const sources = {
    person: workspace.people,
    application: workspace.applications,
    record: workspace.records,
    document: workspace.documents,
  };
  const source = sources[data.sourceType].find(
    (row) => row.id === data.sourceId
  );
  if (!source) throw new HrError('Reminder not found.', 404);
  const tables = {
    person: hrPerson,
    application: hrApplication,
    record: hrRecord,
    document: hrDocument,
  };
  const table = tables[data.sourceType];
  // Recheck the source fields that make this exact deadline valid even if a
  // legacy writer changed data without bumping its version.
  const sourceState = (() => {
    if (data.sourceType === 'person') {
      const p = workspace.people.find((row) => row.id === data.sourceId)!;
      return sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${p.id} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.status}=${p.status} and ${hrPerson.passportExpiry} is ${p.passportExpiry})`;
    }
    if (data.sourceType === 'application') {
      const a = workspace.applications.find((row) => row.id === data.sourceId)!;
      return sql`exists(select 1 from ${hrApplication} where ${hrApplication.id}=${a.id} and ${hrApplication.companyId}=${ctx.companyId} and ${hrApplication.personId}=${a.personId} and ${hrApplication.status}=${a.status} and ${hrApplication.ipaExpiry} is ${a.ipaExpiry} and ${hrApplication.permitExpiry} is ${a.permitExpiry} and ${hrApplication.issuedOn} is ${a.issuedOn})`;
    }
    if (data.sourceType === 'record') {
      const r = workspace.records.find((row) => row.id === data.sourceId)!;
      return sql`exists(select 1 from ${hrRecord} where ${hrRecord.id}=${r.id} and ${hrRecord.companyId}=${ctx.companyId} and ${hrRecord.personId}=${r.personId} and ${hrRecord.kind}=${r.kind} and ${hrRecord.endOn} is ${r.endOn} and (case when json_valid(${hrRecord.detailsJson}) then case when json_type(${hrRecord.detailsJson},'$.supersedesRecordId')='text' then nullif(json_extract(${hrRecord.detailsJson},'$.supersedesRecordId'),'') else null end else null end) is ${supersededRecordId(r)})`;
    }
    const d = workspace.documents.find((row) => row.id === data.sourceId)!;
    return sql`exists(select 1 from ${hrDocument} where ${hrDocument.id}=${d.id} and ${hrDocument.companyId}=${ctx.companyId} and ${hrDocument.personId}=${d.personId} and ${hrDocument.kind}=${d.kind} and ${hrDocument.expiresOn} is ${d.expiresOn} and ${hrDocument.supersedesId} is ${d.supersedesId} and ${hrDocument.sourceType} is ${d.sourceType} and ${hrDocument.sourceId} is ${d.sourceId})`;
  })();
  const identity = and(
    eq(hrExpirySnooze.companyId, ctx.companyId),
    eq(hrExpirySnooze.userId, ctx.userId),
    eq(hrExpirySnooze.personId, data.personId),
    eq(hrExpirySnooze.sourceType, data.sourceType),
    eq(hrExpirySnooze.sourceId, data.sourceId),
    eq(hrExpirySnooze.deadlineKind, data.deadlineKind),
    eq(hrExpirySnooze.dueOn, data.dueOn)
  )!;
  const [old] = await db().select().from(hrExpirySnooze).where(identity);
  if ((old?.version ?? 0) !== data.version) {
    const prior = await previous(ctx, 'save', idempotencyKey, digest);
    if (prior) return saveResult.parse(prior);
    throw new HrError('Reminder changed. Reload and try again.', 409);
  }
  const snoozeId = old?.id ?? randomUUID();
  const next = {
    id: snoozeId,
    companyId: ctx.companyId,
    userId: ctx.userId,
    personId: data.personId,
    sourceType: data.sourceType,
    sourceId: data.sourceId,
    deadlineKind: data.deadlineKind,
    dueOn: data.dueOn,
    untilAt: data.untilAt,
    clearedAt: null,
    reason: data.reason,
    version: data.version + 1,
    createdAt: old?.createdAt ?? now,
    updatedAt: now,
  };
  const result = { id: snoozeId, version: next.version, untilAt: next.untilAt };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      guard({
        table: hrCompany,
        column: 'id',
        where: eq(hrCompany.id, ctx.companyId),
        require: and(
          sql`${deadlineProjection(ctx.companyId, data.personId)}=${projection}`,
          sql`exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}=${person.id} and ${hrPerson.version}=${person.version} and ${hrPerson.status}=${person.status})`,
          sql`exists(select 1 from ${table} where ${table.companyId}=${ctx.companyId} and ${table.id}=${source.id} and ${table.version}=${source.version})`,
          sourceState,
          old
            ? sql`exists(select 1 from ${hrExpirySnooze} where ${identity} and ${hrExpirySnooze.version}=${data.version})`
            : sql`not exists(select 1 from ${hrExpirySnooze} where ${identity})`
        )!,
        message: 'Reminder changed. Reload and try again.',
      }),
      old
        ? q
            .update(hrExpirySnooze)
            .set(next)
            .where(eq(hrExpirySnooze.id, snoozeId))
        : q.insert(hrExpirySnooze).values(next),
      q.insert(hrOperationReceipt).values({
        id: randomUUID(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: idempotencyKey,
        action: 'expiry.snooze.save',
        fingerprint: digest,
        resultJson: JSON.stringify(result),
        createdAt: now,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: data.personId,
          entityType: 'expiry_snooze',
          entityId: snoozeId,
          action: 'expiry.snooze',
          before: old
            ? { untilAt: old.untilAt, clearedAt: old.clearedAt }
            : null,
          after: {
            sourceType: data.sourceType,
            sourceId: data.sourceId,
            deadlineKind: data.deadlineKind,
            dueOn: data.dueOn,
            untilAt: data.untilAt,
          },
          reason: data.reason,
          sensitivity: 'application',
        })
      ),
    ]);
  } catch (error) {
    const prior = await previous(ctx, 'save', idempotencyKey, digest);
    if (prior) return saveResult.parse(prior);
    throw error;
  }
  return result;
}

/** Restore only the caller's record; does not require the source to still exist. */
export async function restoreExpirySnooze(input: HrContext, raw: unknown) {
  const ctx = await authorized(input);
  const data = restoreSchema.parse(raw);
  const { idempotencyKey, ...payload } = data;
  const digest = fingerprint('restore', payload);
  const replay = await previous(ctx, 'restore', idempotencyKey, digest);
  if (replay) return restoreResult.parse(replay);
  const [old] = await db()
    .select()
    .from(hrExpirySnooze)
    .where(
      and(
        eq(hrExpirySnooze.id, data.id),
        eq(hrExpirySnooze.companyId, ctx.companyId),
        eq(hrExpirySnooze.userId, ctx.userId)
      )
    );
  if (!old) throw new HrError('Reminder not found.', 404);
  if (old.version !== data.version || old.clearedAt !== null) {
    const prior = await previous(ctx, 'restore', idempotencyKey, digest);
    if (prior) return restoreResult.parse(prior);
    throw new HrError('Reminder changed. Reload and try again.', 409);
  }
  const now = Date.now();
  const result = { id: old.id, version: old.version + 1, clearedAt: now };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      guard({
        table: hrCompany,
        column: 'id',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${hrExpirySnooze} where ${hrExpirySnooze.id}=${old.id} and ${hrExpirySnooze.companyId}=${ctx.companyId} and ${hrExpirySnooze.userId}=${ctx.userId} and ${hrExpirySnooze.version}=${data.version} and ${hrExpirySnooze.clearedAt} is null)`,
        message: 'Reminder changed. Reload and try again.',
      }),
      q
        .update(hrExpirySnooze)
        .set({ clearedAt: now, updatedAt: now, version: old.version + 1 })
        .where(eq(hrExpirySnooze.id, old.id)),
      q.insert(hrOperationReceipt).values({
        id: randomUUID(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: idempotencyKey,
        action: 'expiry.snooze.restore',
        fingerprint: digest,
        resultJson: JSON.stringify(result),
        createdAt: now,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: old.personId,
          entityType: 'expiry_snooze',
          entityId: old.id,
          action: 'expiry.snooze.restore',
          before: { untilAt: old.untilAt },
          after: { clearedAt: now },
          reason: data.reason,
          sensitivity: 'application',
        })
      ),
    ]);
  } catch (error) {
    const prior = await previous(ctx, 'restore', idempotencyKey, digest);
    if (prior) return restoreResult.parse(prior);
    throw error;
  }
  return result;
}
