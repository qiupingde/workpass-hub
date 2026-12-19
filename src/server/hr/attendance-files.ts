import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAttendanceAttachment } from '@/config/db/hr-attendance-schema';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { AttendanceAttachment } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import {
  attendanceAttachmentScope,
  attendancePersonGuard,
  attendancePersonScope,
} from '@/modules/hr/attendance/access';
import { assertPermission, permissionGuard } from '@/modules/hr/core';

import { HttpError, limitedBody } from './http';
import { validateFileSignature } from './pdf';
import {
  deletePrivateFile,
  readPrivateFile,
  writePrivateFile,
} from './private-files';

export const ATTENDANCE_ATTACHMENT_LIMIT = 3 * 1024 * 1024;
type AttachmentRow = typeof hrAttendanceAttachment.$inferSelect;
const inputSchema = z.object({
  expectedPersonId: z.string().min(1).max(100),
  businessDate: z.iso.date(),
  purpose: z.enum(['event_photo', 'correction']),
  clientUploadId: z.uuid(),
});

function metadata(row: AttachmentRow): AttendanceAttachment {
  return {
    id: row.id,
    filename: row.filename,
    mime: row.mime,
    size: row.size,
    sha256: row.sha256,
    purpose: row.purpose as AttendanceAttachment['purpose'],
    createdAt: row.createdAt,
    canDownload: true,
  };
}

/** Anchor on the company so deletion as well as rebinding fails the guard. */
function unchanged(row: AttachmentRow) {
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, row.companyId),
    require: sql`exists (select 1 from hr_attendance_attachment a
      where a.id=${row.id} and a.company_id=${row.companyId}
      and a.person_id=${row.personId} and a.business_date=${row.businessDate}
      and a.uploaded_by=${row.uploadedBy} and a.version=${row.version}
      and a.event_id is ${row.eventId} and a.correction_id is ${row.correctionId}
      and a.storage_key=${row.storageKey} and a.sha256=${row.sha256})`,
    message: 'Attendance attachment changed. Refresh and retry.',
  });
}

async function authorizeSnapshot(ctx: HrContext, row: AttachmentRow) {
  const scope = await attendanceAttachmentScope(ctx, row);
  await atomic(() => [permissionGuard(ctx), ...scope, unchanged(row)]);
}

async function previousUpload(ctx: HrContext, clientUploadId: string) {
  const [previous] = await db()
    .select()
    .from(hrAttendanceAttachment)
    .where(
      and(
        eq(hrAttendanceAttachment.companyId, ctx.companyId),
        eq(hrAttendanceAttachment.uploadedBy, ctx.userId),
        eq(hrAttendanceAttachment.clientUploadId, clientUploadId)
      )
    )
    .limit(1);
  return previous as AttachmentRow | undefined;
}

/** A strict request cap also applies when Content-Length is absent or false. */
export async function readAttendanceForm(request: Request) {
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data'))
    throw new HttpError('A multipart file upload is required.');
  const bytes = await limitedBody(
    request,
    ATTENDANCE_ATTACHMENT_LIMIT + 64 * 1024
  );
  return new Response(bytes, { headers: { 'content-type': type } }).formData();
}

export async function uploadAttendanceAttachment(
  ctx: HrContext,
  form: FormData
): Promise<AttendanceAttachment> {
  // Duplicate identity fields are ambiguous across multipart implementations.
  for (const key of [
    'companyId',
    'expectedPersonId',
    'businessDate',
    'purpose',
    'clientUploadId',
    'file',
  ]) {
    if (form.getAll(key).length !== 1)
      throw new HttpError(
        'Upload exactly one file and one value for each field.'
      );
  }
  if (form.get('companyId') !== ctx.companyId)
    throw new HttpError('Permission denied.', 403);
  const input = inputSchema.parse(Object.fromEntries(form));
  await attendancePersonScope(ctx, input.expectedPersonId, input.businessDate);
  if (input.purpose === 'event_photo') {
    assertPermission(ctx, 'self.clock');
    if (ctx.personId !== input.expectedPersonId)
      throw new HttpError('Permission denied.', 403);
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError('Select a file.');
  if (file.size < 1 || file.size > ATTENDANCE_ATTACHMENT_LIMIT)
    throw new HttpError(
      'Attendance evidence must be between 1 byte and 3 MiB.',
      413
    );
  if (
    ![
      'image/png',
      'image/jpeg',
      ...(input.purpose === 'correction' ? ['application/pdf'] : []),
    ].includes(file.type)
  )
    throw new HttpError('Unsupported attendance evidence file type.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, file.type);
  const row: AttachmentRow = {
    id: randomUUID(),
    companyId: ctx.companyId,
    personId: input.expectedPersonId,
    businessDate: input.businessDate,
    uploadedBy: ctx.userId,
    clientUploadId: input.clientUploadId,
    purpose: input.purpose,
    filename:
      file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180) || 'evidence',
    mime: file.type,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    storageKey: randomUUID(),
    eventId: null,
    correctionId: null,
    version: 1,
    createdAt: Date.now(),
  };
  async function replay(previous: AttachmentRow) {
    if (
      [
        'personId',
        'businessDate',
        'purpose',
        'filename',
        'mime',
        'size',
        'sha256',
      ].some(
        (key) =>
          previous[key as keyof AttachmentRow] !==
          row[key as keyof AttachmentRow]
      )
    )
      throw new HttpError(
        'Attendance upload key was already used for different content.',
        409
      );
    await authorizeSnapshot(ctx, previous);
    return metadata(previous);
  }
  const previous = await previousUpload(ctx, input.clientUploadId);
  if (previous) return replay(previous);
  await writePrivateFile(row.storageKey, bytes);
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      attendancePersonGuard(ctx, row.personId, row.businessDate),
      q.insert(hrAttendanceAttachment).values(row),
    ]);
  } catch (error) {
    // This request generated a fresh key. Never delete the concurrent winner's file.
    await deletePrivateFile(row.storageKey).catch(() => {});
    const winner = await previousUpload(ctx, input.clientUploadId);
    if (winner) return replay(winner);
    throw error;
  }
  await authorizeSnapshot(ctx, row);
  return metadata(row);
}

export async function downloadAttendanceAttachment(ctx: HrContext, id: string) {
  const [row] = await db()
    .select()
    .from(hrAttendanceAttachment)
    .where(
      and(
        eq(hrAttendanceAttachment.id, id),
        eq(hrAttendanceAttachment.companyId, ctx.companyId)
      )
    )
    .limit(1);
  if (!row) throw new HttpError('Attendance attachment not found.', 404);
  await authorizeSnapshot(ctx, row);
  let bytes: Uint8Array;
  try {
    bytes = await readPrivateFile(row.storageKey);
  } catch {
    throw new HttpError('Attendance attachment file is unavailable.', 404);
  }
  // Storage can be slow; membership, parent visibility and the version are checked again.
  await authorizeSnapshot(ctx, row);
  if (
    bytes.length !== row.size ||
    createHash('sha256').update(bytes).digest('hex') !== row.sha256
  )
    throw new HttpError(
      'Attendance attachment failed its integrity check.',
      409
    );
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
