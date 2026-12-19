import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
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
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requireApplication,
  requirePerson,
  versionGuard,
} from '@/modules/hr/core';

import { HttpError } from './http';
import { validateFile, validateFileSignature } from './pdf';
import {
  deletePrivateFile,
  readPrivateFile,
  writePrivateFile,
} from './private-files';

export { directory, filePath } from './private-files';

const kinds = [
  'passport',
  'ipa_worker',
  'ipa_employer',
  'ipa_unknown',
  'work_permit',
  'education',
  'certificate',
  'insurance',
  'security_bond',
  'pcp',
  'medical',
  'mc',
  'contract',
  'onboard',
  'application_receipt',
  'payment_receipt',
  'other',
] as const;
function checkKind(ctx: HrContext, kind: string, write = false) {
  if (kind === 'payment_receipt') {
    assertPermission(ctx, write ? 'payment.write' : 'finance.read');
    return;
  }
  assertPermission(ctx, write ? 'documents.write' : 'documents.read');
  if (['medical', 'mc'].includes(kind)) assertPermission(ctx, 'medical.read');
}
export async function uploadDocument(ctx: HrContext, form: FormData) {
  if (form.getAll('file').length !== 1)
    throw new HttpError('Upload exactly one file.');
  const input = z
    .object({
      personId: z.string().min(1),
      applicationId: z.string().nullable(),
      kind: z.enum(kinds),
      sourceType: z
        .enum(['payment', 'payroll', 'advance', 'record'])
        .nullable(),
      sourceId: z.string().min(1).nullable(),
      supersedesId: z.string().min(1).nullable(),
      expiresOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable(),
    })
    .parse({
      personId: form.get('personId'),
      applicationId: form.get('applicationId') || null,
      kind: form.get('kind') || 'other',
      sourceType: form.get('sourceType') || null,
      sourceId: form.get('sourceId') || null,
      supersedesId: form.get('supersedesId') || null,
      expiresOn: form.get('expiresOn') || null,
    });
  checkKind(ctx, input.kind, true);
  const person = await requirePerson(ctx, input.personId);
  if (input.expiresOn) {
    const parsed = new Date(input.expiresOn + 'T00:00:00Z');
    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== input.expiresOn
    )
      throw new HttpError('Invalid expiry date.');
  }
  if (!!input.sourceType !== !!input.sourceId)
    throw new HttpError('Select a valid source record.');
  let linkedRecord: typeof hrRecord.$inferSelect | undefined;
  let financialSourceGuard: SQL | undefined;
  if (input.sourceType === 'record' && input.sourceId) {
    assertPermission(ctx, 'record.read');
    [linkedRecord] = await db()
      .select()
      .from(hrRecord)
      .where(
        and(
          eq(hrRecord.id, input.sourceId),
          eq(hrRecord.companyId, ctx.companyId)
        )
      )
      .limit(1);
    if (
      !linkedRecord ||
      linkedRecord.personId !== input.personId ||
      linkedRecord.kind !== input.kind ||
      (input.applicationId != null &&
        linkedRecord.applicationId !== input.applicationId)
    )
      throw new HttpError(
        'Source record does not belong to this person or company.'
      );
  } else if (
    input.sourceType &&
    input.sourceType !== 'record' &&
    input.sourceId
  ) {
    if (input.kind !== 'payment_receipt')
      throw new HttpError('Financial sources require a payment receipt.');
    const table = {
      payment: hrPayment,
      payroll: hrPayroll,
      advance: hrAdvance,
    }[input.sourceType];
    const [source] = await db()
      .select({ personId: table.personId, version: table.version })
      .from(table)
      .where(
        and(eq(table.id, input.sourceId), eq(table.companyId, ctx.companyId))
      )
      .limit(1);
    if (!source || source.personId !== input.personId)
      throw new HttpError(
        'Source record does not belong to this person or company.'
      );
    financialSourceGuard = sql`exists (select 1 from ${table} s where s.id=${input.sourceId} and s.company_id=${ctx.companyId} and s.person_id=${input.personId} and s.version=${source.version})`;
  }
  let version = 1;
  let previousMetadata: Record<string, unknown> | null = null;
  let previousDocument: typeof hrDocument.$inferSelect | undefined;
  if (input.supersedesId) {
    const [previous] = await db()
      .select()
      .from(hrDocument)
      .where(
        and(
          eq(hrDocument.id, input.supersedesId),
          eq(hrDocument.companyId, ctx.companyId)
        )
      )
      .limit(1);
    if (
      !previous ||
      previous.personId !== input.personId ||
      previous.kind !== input.kind ||
      previous.applicationId !== input.applicationId ||
      previous.sourceId !== input.sourceId ||
      previous.sourceType !== input.sourceType
    )
      throw new HttpError('Previous version belongs to a different record.');
    const { storageKey: previousKey, ...metadata } = previous;
    previousDocument = previous;
    previousMetadata = metadata;
    checkKind(ctx, previous.kind, true);
    version = previous.version + 1;
  }
  let linkedApplication: typeof hrApplication.$inferSelect | undefined;
  if (input.applicationId) {
    linkedApplication = await requireApplication(ctx, input.applicationId);
    if (!linkedApplication || linkedApplication.personId !== input.personId)
      throw new HttpError('Application belongs to another person.');
  }
  const file = form.get('file');
  if (!validateFile(file)) throw new HttpError('Invalid file.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, file.type);
  // The deadline list reads the profile, so the current passport document's
  // expiry becomes the profile expiry. The current passport is the latest
  // version expiring last: a separate upload only moves the expiry forward, and
  // a replacement (which may correct the date) applies only when no other
  // current passport document expires later, so a rescan of an old passport
  // never hides a renewal. Requires the right to edit the profile.
  const laterPassport =
    input.kind === 'passport' && input.expiresOn
      ? (
          await db()
            .select({ id: hrDocument.id })
            .from(hrDocument)
            .where(
              and(
                eq(hrDocument.companyId, ctx.companyId),
                eq(hrDocument.personId, input.personId),
                eq(hrDocument.kind, 'passport'),
                sql`${hrDocument.id} <> ${input.supersedesId ?? ''}`,
                sql`${hrDocument.expiresOn} > ${input.expiresOn}`,
                sql`not exists (select 1 from hr_document as next_version where next_version.supersedes_id = ${hrDocument.id} and next_version.company_id = ${ctx.companyId})`
              )
            )
            .limit(1)
        ).length > 0
      : false;
  const syncPassportExpiry =
    input.kind === 'passport' &&
    !!input.expiresOn &&
    ctx.permissions.includes('person.write') &&
    input.expiresOn !== person.passportExpiry &&
    !laterPassport &&
    (input.supersedesId
      ? true
      : !person.passportExpiry || input.expiresOn > person.passportExpiry);
  const id = randomUUID();
  const now = Date.now();
  const document = {
    id,
    companyId: ctx.companyId,
    ...input,
    filename: file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180),
    mime: file.type,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    storageKey: randomUUID(),
    version,
    createdBy: ctx.userId,
    createdAt: now,
    updatedAt: now,
  };
  await writePrivateFile(document.storageKey, bytes);
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      guard({
        table: hrCompany,
        column: 'uen',
        where: eq(hrCompany.id, ctx.companyId),
        require: and(
          sql`exists (select 1 from ${hrPerson} p where p.id=${person.id} and p.company_id=${ctx.companyId} and p.version=${person.version})`,
          linkedApplication
            ? sql`exists (select 1 from ${hrApplication} a where a.id=${linkedApplication.id} and a.company_id=${ctx.companyId} and a.person_id=${input.personId} and a.version=${linkedApplication.version})`
            : undefined,
          previousDocument
            ? sql`exists (select 1 from ${hrDocument} d where d.id=${previousDocument.id} and d.company_id=${ctx.companyId} and d.person_id=${input.personId} and d.version=${previousDocument.version})`
            : undefined
        )!,
        message: 'Source record changed. Reload and try again.',
      }),
      syncPassportExpiry &&
        guard({
          table: hrCompany,
          column: 'currency',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`not exists (
          select 1 from ${hrDocument} d
          where d.company_id=${ctx.companyId} and d.person_id=${input.personId}
            and d.kind='passport' and d.id<>${input.supersedesId ?? ''}
            and d.expires_on>${input.expiresOn}
            and not exists (select 1 from ${hrDocument} next_version where next_version.company_id=${ctx.companyId} and next_version.supersedes_id=d.id)
        )`,
          message: 'Source record changed. Reload and try again.',
        }),
      financialSourceGuard &&
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: financialSourceGuard,
          message: 'Source record changed. Reload and try again.',
        }),
      linkedRecord && versionGuard(ctx, hrRecord, linkedRecord),
      linkedRecord &&
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`exists (select 1 from ${hrRecord} r where r.id=${linkedRecord.id} and r.company_id=${ctx.companyId} and r.person_id=${input.personId} and r.kind=${input.kind} and r.version=${linkedRecord.version})`,
          message: 'Source record changed. Reload and try again.',
        }),
      input.supersedesId &&
        guard({
          table: hrDocument,
          column: 'mime',
          where: and(
            eq(hrDocument.id, input.supersedesId),
            eq(hrDocument.companyId, ctx.companyId)
          ),
          require: sql`not exists (select 1 from hr_document as next_version where next_version.supersedes_id = ${input.supersedesId} and next_version.company_id = ${ctx.companyId})`,
          message:
            'This document already has a newer version. Refresh and replace the latest version.',
        }),
      q.insert(hrDocument).values(document),
      ...(syncPassportExpiry
        ? [
            versionGuard(ctx, hrPerson, person),
            q
              .update(hrPerson)
              .set({
                passportExpiry: input.expiresOn,
                version: person.version + 1,
                updatedAt: now,
              })
              .where(
                and(
                  eq(hrPerson.id, person.id),
                  eq(hrPerson.companyId, ctx.companyId)
                )
              ),
            q.insert(hrAuditLog).values(
              auditLogValues(ctx, {
                personId: person.id,
                entityType: 'person',
                entityId: person.id,
                action: 'person.passportExpiry.fromDocument',
                before: { passportExpiry: person.passportExpiry },
                after: { passportExpiry: input.expiresOn, documentId: id },
                sensitivity: 'person',
              })
            ),
          ]
        : []),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: input.personId,
          entityType: 'document',
          entityId: id,
          action: input.supersedesId ? 'document.replace' : 'document.upload',
          before: previousMetadata,
          after: (({ storageKey, ...metadata }) => metadata)(document),
          reason: z
            .string()
            .max(4000)
            .parse(form.get('changeReason') || ''),
          sensitivity: ['medical', 'mc'].includes(input.kind)
            ? 'medical'
            : input.kind === 'payment_receipt'
              ? 'finance'
              : 'document',
        })
      ),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId: input.personId,
          category: 'documents',
          eventType: 'document_uploaded',
          title: 'Document uploaded',
          occurredOn: new Date(now + 8 * 3600000).toISOString().slice(0, 10),
          sourceType: 'document',
          sourceId: id,
          details: { kind: input.kind, filename: document.filename },
          sensitivity: ['medical', 'mc'].includes(input.kind)
            ? 'medical'
            : input.kind === 'payment_receipt'
              ? 'finance'
              : 'documents',
        })
      ),
    ]);
  } catch (e) {
    await deletePrivateFile(document.storageKey).catch(() => {});
    throw e;
  }
  const { storageKey, ...metadata } = document;
  return metadata;
}
export async function downloadDocument(ctx: HrContext, id: string) {
  const [doc] = await db()
    .select()
    .from(hrDocument)
    .where(and(eq(hrDocument.id, id), eq(hrDocument.companyId, ctx.companyId)))
    .limit(1);
  if (!doc) throw new HttpError('Document not found.', 404);
  checkKind(ctx, doc.kind);
  await requirePerson(ctx, doc.personId);
  let bytes: Uint8Array;
  try {
    bytes = await readPrivateFile(doc.storageKey);
  } catch {
    throw new HttpError(
      'Document file is unavailable. Restore the file backup.',
      404
    );
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': doc.mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "sandbox; default-src 'none'; frame-ancestors 'self'",
    },
  });
}
