import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  claimAttachment,
  claimRequest,
  claimUpload,
} from '@/config/db/hr-claim-schema';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';
import { claimAuthority } from '@/modules/hr/claims/authority';
import { ClaimService } from '@/modules/hr/claims/service';

import { HttpError, limitedBody } from './http';
import { validateFileSignature } from './pdf';
import {
  deletePrivateFile,
  readPrivateFile,
  writePrivateFile,
} from './private-files';

const limit = 3 * 1024 * 1024;
const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
const aad = (companyId: string, requestId: string, storageKey: string) =>
  new TextEncoder().encode(JSON.stringify([companyId, requestId, storageKey]));
async function key() {
  const secret = process.env.CONFIG_ENCRYPTION_KEY || '';
  if (secret.length < 32)
    throw new HttpError('Private attachment encryption is unavailable.', 503);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode('workpass-claim-receipt-v1:' + secret)
  );
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}
async function seal(
  bytes: Uint8Array,
  companyId: string,
  requestId: string,
  storageKey: string
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aad(companyId, requestId, storageKey),
      },
      await key(),
      new Uint8Array(bytes)
    )
  );
  const result = new Uint8Array(iv.length + encrypted.length);
  result.set(iv);
  result.set(encrypted, iv.length);
  return result;
}
async function open(
  bytes: Uint8Array,
  companyId: string,
  requestId: string,
  storageKey: string
) {
  if (bytes.length < 29)
    throw new HttpError('Receipt integrity verification failed.', 409);
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: new Uint8Array(bytes.slice(0, 12)),
          additionalData: aad(companyId, requestId, storageKey),
        },
        await key(),
        new Uint8Array(bytes.slice(12))
      )
    );
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('Receipt integrity verification failed.', 409);
  }
}
export async function readClaimReceiptForm(request: Request) {
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data'))
    throw new HttpError('A multipart file upload is required.');
  return new Response(await limitedBody(request, limit + 65536), {
    headers: { 'content-type': type },
  }).formData();
}

/** Recovery is read-only: a stored upload is shown only to its uploader while
 * the same draft remains authorized and no attachment (including removed or
 * another tenant's row) references its storage key. It never deletes bytes. */
export async function unlinkedClaimUploads(ctx: HrContext, requestId: string) {
  const id = z.string().min(1).max(100).parse(requestId);
  const lookup = async () =>
    (
      await db()
        .select()
        .from(claimRequest)
        .where(
          and(
            eq(claimRequest.companyId, ctx.companyId),
            eq(claimRequest.id, id)
          )
        )
        .limit(1)
    )[0];
  const request = await lookup();
  if (
    !request ||
    request.status !== 'draft' ||
    ![request.applicantUserId, request.createdBy].includes(ctx.userId)
  )
    throw new HttpError('Receipt unavailable.', 404);
  const authority = claimAuthority(ctx);
  const authorize = () =>
    authority.authorize(
      { companyId: ctx.companyId, userId: ctx.userId },
      request.applicantUserId === ctx.userId ? 'claim.submit' : 'claim.proxy',
      request.personId
    );
  await authorize();
  const rows = await db()
    .select({
      uploadToken: claimUpload.id,
      mimeType: claimUpload.mimeType,
      bytes: claimUpload.bytes,
      createdAt: claimUpload.createdAt,
    })
    .from(claimUpload)
    .where(
      and(
        eq(claimUpload.companyId, ctx.companyId),
        eq(claimUpload.requestId, id),
        eq(claimUpload.ownerUserId, ctx.userId),
        sql`not exists(select 1 from ${claimAttachment} where ${claimAttachment.storageKey}=${claimUpload.storageKey})`
      )
    )
    .limit(21);
  await authorize();
  const latest = await lookup();
  if (
    !latest ||
    latest.status !== 'draft' ||
    latest.version !== request.version ||
    latest.applicantUserId !== request.applicantUserId ||
    latest.createdBy !== request.createdBy ||
    latest.personId !== request.personId
  )
    throw new HttpError('Receipt unavailable.', 404);
  if (rows.length > 20) throw new HttpError('Too many pending uploads.', 409);
  return { items: rows };
}
export async function uploadClaimReceipt(ctx: HrContext, form: FormData) {
  for (const name of ['companyId', 'requestId', 'clientUploadId', 'file'])
    if (form.getAll(name).length !== 1)
      throw new HttpError(
        'Upload exactly one file and one value for each field.'
      );
  if (form.get('companyId') !== ctx.companyId)
    throw new HttpError('Receipt unavailable.', 404);
  const input = z
    .object({ requestId: z.string().min(1).max(100), clientUploadId: z.uuid() })
    .parse(Object.fromEntries(form));
  const [request] = await db()
    .select()
    .from(claimRequest)
    .where(
      and(
        eq(claimRequest.companyId, ctx.companyId),
        eq(claimRequest.id, input.requestId)
      )
    )
    .limit(1);
  if (
    !request ||
    request.status !== 'draft' ||
    ![request.applicantUserId, request.createdBy].includes(ctx.userId)
  )
    throw new HttpError('Receipt unavailable.', 404);
  const authority = claimAuthority(ctx);
  const auth = await authority.authorize(
    { companyId: ctx.companyId, userId: ctx.userId },
    request.applicantUserId === ctx.userId ? 'claim.submit' : 'claim.proxy',
    request.personId
  );
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError('Select a file.');
  if (!file.size || file.size > limit)
    throw new HttpError('File must be between 1 byte and 3 MiB.', 413);
  if (!['application/pdf', 'image/png', 'image/jpeg'].includes(file.type))
    throw new HttpError('Unsupported file type.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, file.type);
  const row = {
    id: randomUUID(),
    companyId: ctx.companyId,
    requestId: request.id,
    ownerUserId: ctx.userId,
    clientUploadId: input.clientUploadId,
    storageKey: randomUUID(),
    sha256: hash(bytes),
    mimeType: file.type,
    bytes: bytes.length,
    createdAt: Date.now(),
  };
  const find = async () =>
    (
      await db()
        .select()
        .from(claimUpload)
        .where(
          and(
            eq(claimUpload.companyId, ctx.companyId),
            eq(claimUpload.ownerUserId, ctx.userId),
            eq(claimUpload.clientUploadId, input.clientUploadId)
          )
        )
        .limit(1)
    )[0];
  const replay = (old: typeof row) => {
    if (
      old.requestId !== row.requestId ||
      old.sha256 !== row.sha256 ||
      old.mimeType !== row.mimeType ||
      old.bytes !== row.bytes
    )
      throw new HttpError(
        'Upload key was already used for different content.',
        409
      );
    return { uploadToken: old.id };
  };
  const previous = await find();
  if (previous) return replay(previous);
  await writePrivateFile(
    row.storageKey,
    await seal(bytes, row.companyId, row.requestId, row.storageKey)
  );
  try {
    await atomic((q) => [
      ...auth.guards,
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${claimRequest} where ${claimRequest.companyId}=${ctx.companyId} and ${claimRequest.id}=${request.id} and ${claimRequest.version}=${request.version} and ${claimRequest.status}='draft' and (${claimRequest.applicantUserId}=${ctx.userId} or ${claimRequest.createdBy}=${ctx.userId})) and (select count(*) from ${claimUpload} where ${claimUpload.companyId}=${ctx.companyId} and ${claimUpload.requestId}=${request.id}) < 20`,
        message: 'CLAIM_CHANGED',
      }),
      q.insert(claimUpload).values(row),
    ]);
  } catch (error) {
    await deletePrivateFile(row.storageKey).catch(() => {});
    const winner = await find();
    if (winner) return replay(winner);
    throw error;
  }
  return { uploadToken: row.id };
}
export async function downloadClaimReceipt(
  ctx: HrContext,
  requestId: string,
  id: string
) {
  const service = new ClaimService(claimAuthority(ctx));
  const actor = { companyId: ctx.companyId, userId: ctx.userId };
  const file = await service.attachmentForDownload(actor, requestId, id);
  let packed: Uint8Array;
  try {
    packed = await readPrivateFile(file.storageKey);
  } catch {
    throw new HttpError('Receipt unavailable.', 404);
  }
  const bytes = await open(packed, ctx.companyId, requestId, file.storageKey);
  if (bytes.length !== file.bytes || hash(bytes) !== file.sha256)
    throw new HttpError('Receipt integrity verification failed.', 409);
  await service.attachmentForDownload(actor, requestId, id);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': file.mimeType,
      'Content-Length': String(bytes.length),
      'Content-Disposition': 'attachment; filename="receipt"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "sandbox; default-src 'none'; frame-ancestors 'none'",
    },
  });
}
