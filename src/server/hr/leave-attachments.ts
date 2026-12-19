import { createHash, randomUUID } from 'node:crypto';
import { and, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveAttachment } from '@/config/db/hr-leave-attachment-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';
import { auditLogValues, permissionGuard } from '@/modules/hr/core';
import {
  leaveOwnScope,
  leaveReviewScope,
} from '@/modules/hr/leave-management/scope';
import { current } from '@/modules/hr/leave-management/shared';

import { HttpError, limitedBody } from './http';
import { validateFileSignature } from './pdf';
import {
  deletePrivateFile,
  readPrivateFile,
  writePrivateFile,
} from './private-files';

const LIMIT = 3 * 1024 * 1024;
const MAX_FILES = 8;
type Attachment = typeof hrLeaveAttachment.$inferSelect;
const idSchema = z.string().min(1).max(100);
const uploadSchema = z.object({
  requestId: idSchema,
  clientUploadId: z.uuid(),
});
const medicalSchema = z.object({
  certificateDate: z.iso.date().optional(),
  certificateDays: z.number().int().min(1).max(365).optional(),
  clinic: z.string().trim().min(1).max(180).optional(),
});
const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

function access(ctx: HrContext) {
  // The employee owns their request. A reviewer can see medical proof only at
  // their current approval stage. HR/admin with explicit medical permission may
  // also see earlier requests that the leave system already makes visible.
  const medicalReviewer =
    ['admin', 'hr'].includes(ctx.role) &&
    ctx.permissions.includes('medical.read');
  return and(
    eq(hrLeaveRequest.companyId, ctx.companyId),
    eq(hrLeaveRequest.leaveType, 'sick'),
    or(
      leaveOwnScope(ctx),
      and(eq(hrLeaveRequest.status, 'pending'), leaveReviewScope(ctx)),
      medicalReviewer
        ? and(
            sql`${hrLeaveRequest.status} <> 'pending'`,
            leaveReviewScope(ctx, false)
          )
        : sql`0`
    )
  )!;
}

async function requestFor(ctx: HrContext, requestId: string, upload = false) {
  await current(ctx);
  const [row] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.id, requestId),
        access(ctx),
        upload ? leaveOwnScope(ctx) : undefined,
        upload
          ? sql`${hrLeaveRequest.status} in ('pending','approved')`
          : undefined
      )
    )
    .limit(1);
  if (!row) throw new HttpError('Leave attachment is unavailable.', 404);
  return row;
}

function requestGuard(
  ctx: HrContext,
  requestId: string,
  personId: string,
  upload: boolean,
  enforceLimit = true
) {
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id}=${requestId}
      and ${hrLeaveRequest.personId}=${personId} and ${access(ctx)}
      ${
        upload
          ? sql`and ${leaveOwnScope(ctx)} and ${hrLeaveRequest.status} in ('pending','approved')
      ${enforceLimit ? sql`and (select count(*) from ${hrLeaveAttachment} where ${hrLeaveAttachment.companyId}=${ctx.companyId} and ${hrLeaveAttachment.requestId}=${requestId}) < ${MAX_FILES}` : sql``}`
          : sql``
      })`,
    message: 'Leave attachment access changed. Refresh and retry.',
  });
}

async function key() {
  const secret = process.env.CONFIG_ENCRYPTION_KEY || '';
  if (secret.length < 32)
    throw new HttpError('Private attachment encryption is unavailable.', 503);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode('workpass-leave-attachment-v1:' + secret)
  );
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}
const aad = (
  row: Pick<Attachment, 'id' | 'companyId' | 'requestId' | 'personId'>
) =>
  new TextEncoder().encode(
    JSON.stringify([row.id, row.companyId, row.requestId, row.personId])
  );
async function seal(bytes: Uint8Array, row: Attachment) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad(row) },
      await key(),
      new Uint8Array(bytes)
    )
  );
  const packed = new Uint8Array(iv.length + ciphertext.length);
  packed.set(iv);
  packed.set(ciphertext, iv.length);
  return packed;
}
async function open(bytes: Uint8Array, row: Attachment) {
  if (bytes.length < 29)
    throw new HttpError('Leave attachment failed integrity verification.', 409);
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: new Uint8Array(bytes.slice(0, 12)),
          additionalData: aad(row),
        },
        await key(),
        new Uint8Array(bytes.slice(12))
      )
    );
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('Leave attachment failed integrity verification.', 409);
  }
}
const metadataAad = (row: Attachment) =>
  new TextEncoder().encode(
    'medical-metadata:' + new TextDecoder().decode(aad(row))
  );
async function sealMedical(
  row: Attachment,
  value: z.infer<typeof medicalSchema>
) {
  if (!Object.keys(value).length) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: metadataAad(row) },
      await key(),
      bytes
    )
  );
  const packed = new Uint8Array(iv.length + ciphertext.length);
  packed.set(iv);
  packed.set(ciphertext, iv.length);
  return Buffer.from(packed).toString('base64');
}
async function readMedical(row: Attachment) {
  if (!row.medicalMetadataCipher) return null;
  try {
    const packed = new Uint8Array(
      Buffer.from(row.medicalMetadataCipher, 'base64')
    );
    if (packed.length < 29) throw new Error('Invalid metadata');
    const bytes = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: packed.slice(0, 12),
        additionalData: metadataAad(row),
      },
      await key(),
      packed.slice(12)
    );
    return medicalSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw new HttpError('Leave attachment failed integrity verification.', 409);
  }
}
const metadata = async (row: Attachment) => ({
  id: row.id,
  requestId: row.requestId,
  filename: row.filename,
  mime: row.mime,
  size: row.size,
  createdAt: row.createdAt,
  medical: await readMedical(row),
});

export async function readLeaveAttachmentForm(request: Request) {
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data'))
    throw new HttpError('A multipart file upload is required.');
  return new Response(await limitedBody(request, LIMIT + 64 * 1024), {
    headers: { 'content-type': type },
  }).formData();
}

export async function listLeaveAttachments(ctx: HrContext, requestId: string) {
  const request = await requestFor(ctx, idSchema.parse(requestId));
  const rows = await db()
    .select()
    .from(hrLeaveAttachment)
    .where(
      and(
        eq(hrLeaveAttachment.companyId, ctx.companyId),
        eq(hrLeaveAttachment.requestId, request.id)
      )
    )
    .orderBy(hrLeaveAttachment.createdAt)
    .limit(MAX_FILES);
  await atomic(() => [
    permissionGuard(ctx),
    requestGuard(ctx, request.id, request.personId, false),
  ]);
  const result = await Promise.all(rows.map(metadata));
  await current(ctx);
  await atomic((q) => [
    permissionGuard(ctx),
    requestGuard(ctx, request.id, request.personId, false),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: request.personId,
        entityType: 'leave_attachment_list',
        entityId: request.id,
        action: 'leave.attachment.list',
        sensitivity: 'medical',
      })
    ),
  ]);
  return result;
}

export async function uploadLeaveAttachment(ctx: HrContext, form: FormData) {
  for (const name of ['companyId', 'requestId', 'clientUploadId', 'file'])
    if (form.getAll(name).length !== 1)
      throw new HttpError(
        'Upload exactly one file and one value for each field.'
      );
  for (const name of ['certificateDate', 'certificateDays', 'clinic'])
    if (
      form.getAll(name).length > 1 ||
      (form.has(name) && typeof form.get(name) !== 'string')
    )
      throw new HttpError('Invalid medical certificate information.');
  if (form.get('companyId') !== ctx.companyId)
    throw new HttpError('Leave attachment is unavailable.', 404);
  const input = uploadSchema.parse(Object.fromEntries(form));
  const date = String(form.get('certificateDate') ?? '').trim();
  const days = String(form.get('certificateDays') ?? '').trim();
  const clinic = String(form.get('clinic') ?? '').trim();
  if (days && !/^[1-9]\d{0,2}$/.test(days))
    throw new HttpError('Invalid medical certificate information.');
  const medical = medicalSchema.parse({
    ...(date ? { certificateDate: date } : {}),
    ...(days ? { certificateDays: Number(days) } : {}),
    ...(clinic ? { clinic } : {}),
  });
  const request = await requestFor(ctx, input.requestId, true);
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError('Select a file.');
  if (file.size < 1 || file.size > LIMIT)
    throw new HttpError('File must be between 1 byte and 3 MiB.', 413);
  if (!['application/pdf', 'image/png', 'image/jpeg'].includes(file.type))
    throw new HttpError('Unsupported file type.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, file.type);
  const row: Attachment = {
    id: randomUUID(),
    companyId: ctx.companyId,
    requestId: request.id,
    personId: request.personId,
    uploadedBy: ctx.userId,
    clientUploadId: input.clientUploadId,
    filename:
      file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180) || 'evidence',
    mime: file.type,
    size: bytes.length,
    sha256: hash(bytes),
    storageKey: randomUUID(),
    medicalMetadataCipher: null,
    createdAt: Date.now(),
  };
  row.medicalMetadataCipher = await sealMedical(row, medical);
  const uploadResult = async (item: Attachment) => {
    const result = await metadata(item);
    await current(ctx);
    await atomic(() => [
      permissionGuard(ctx),
      requestGuard(ctx, item.requestId, item.personId, true, false),
    ]);
    return result;
  };
  const findPrevious = async () =>
    (
      await db()
        .select()
        .from(hrLeaveAttachment)
        .where(
          and(
            eq(hrLeaveAttachment.companyId, ctx.companyId),
            eq(hrLeaveAttachment.uploadedBy, ctx.userId),
            eq(hrLeaveAttachment.clientUploadId, input.clientUploadId)
          )
        )
        .limit(1)
    )[0] as Attachment | undefined;
  const replay = async (old: Attachment) => {
    if (
      old.requestId !== row.requestId ||
      old.personId !== row.personId ||
      old.sha256 !== row.sha256 ||
      old.mime !== row.mime ||
      old.filename !== row.filename ||
      JSON.stringify((await readMedical(old)) ?? {}) !== JSON.stringify(medical)
    )
      throw new HttpError(
        'Upload key was already used for different content.',
        409
      );
    await requestFor(ctx, old.requestId, true);
    await atomic(() => [
      permissionGuard(ctx),
      requestGuard(ctx, old.requestId, old.personId, true, false),
    ]);
    return uploadResult(old);
  };
  const previous = await findPrevious();
  if (previous) return replay(previous);
  await writePrivateFile(row.storageKey, await seal(bytes, row));
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      requestGuard(ctx, row.requestId, row.personId, true),
      q.insert(hrLeaveAttachment).values(row),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: row.personId,
          entityType: 'leave_attachment',
          entityId: row.id,
          action: 'leave.attachment.upload',
          after: { requestId: row.requestId },
          sensitivity: 'medical',
        })
      ),
    ]);
  } catch (error) {
    await deletePrivateFile(row.storageKey).catch(() => {});
    const winner = await findPrevious();
    if (winner) return replay(winner);
    throw error;
  }
  await requestFor(ctx, row.requestId, true);
  return uploadResult(row);
}

export async function downloadLeaveAttachment(ctx: HrContext, id: string) {
  const [row] = await db()
    .select()
    .from(hrLeaveAttachment)
    .where(
      and(
        eq(hrLeaveAttachment.id, idSchema.parse(id)),
        eq(hrLeaveAttachment.companyId, ctx.companyId)
      )
    )
    .limit(1);
  if (!row) throw new HttpError('Leave attachment is unavailable.', 404);
  await requestFor(ctx, row.requestId);
  await atomic(() => [
    permissionGuard(ctx),
    requestGuard(ctx, row.requestId, row.personId, false),
  ]);
  let stored: Uint8Array;
  try {
    stored = await readPrivateFile(row.storageKey);
  } catch {
    throw new HttpError('Leave attachment is unavailable.', 404);
  }
  const bytes = await open(stored, row);
  if (bytes.length !== row.size || hash(bytes) !== row.sha256)
    throw new HttpError('Leave attachment failed integrity verification.', 409);
  await current(ctx);
  await atomic((q) => [
    permissionGuard(ctx),
    requestGuard(ctx, row.requestId, row.personId, false),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: row.personId,
        entityType: 'leave_attachment',
        entityId: row.id,
        action: 'leave.attachment.read',
        after: { requestId: row.requestId },
        sensitivity: 'medical',
      })
    ),
  ]);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': row.mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "sandbox; default-src 'none'; frame-ancestors 'none'",
    },
  });
}
