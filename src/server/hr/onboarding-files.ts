import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrOnboardingFile } from '@/config/db/hr-onboarding-file-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import type { HrContext } from '@/config/hr/types';
import {
  assertCurrentContext,
  assertPermission,
  auditLogValues,
  permissionGuard,
} from '@/modules/hr/core';
import { parseIpaText } from '@/modules/hr/ipa-parser';

import { HttpError } from './http';
import { readVerifiedOnboardingSource } from './onboarding-source-integrity';
import { extractPdfText, validateFile, validateFileSignature } from './pdf';
import { deletePrivateFile, writePrivateFile } from './private-files';

async function draftFor(ctx: HrContext, id: string) {
  assertPermission(ctx, 'person.write');
  assertPermission(ctx, 'application.write');
  const [draft] = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(
      and(
        eq(hrOnboardingDraft.id, id),
        eq(hrOnboardingDraft.companyId, ctx.companyId)
      )
    )
    .limit(1);
  if (!draft) throw new HttpError('Draft not found.', 404);
  return draft;
}
/** The selected slot and optional captured metadata must still match one database snapshot. */
export async function assertOnboardingSourceCurrent(
  ctx: HrContext,
  draftId: string,
  slot: 'primary' | 'secondary',
  fileId: string,
  captured?: { sha256: string } | typeof hrOnboardingFile.$inferSelect
) {
  const pointer =
    slot === 'secondary'
      ? hrOnboardingDraft.secondarySourceFileId
      : hrOnboardingDraft.sourceFileId;
  const [current] = await db()
    .select({ id: hrOnboardingFile.id })
    .from(hrOnboardingDraft)
    .innerJoin(
      hrOnboardingFile,
      and(
        eq(hrOnboardingFile.id, pointer),
        eq(hrOnboardingFile.companyId, hrOnboardingDraft.companyId),
        eq(hrOnboardingFile.draftId, hrOnboardingDraft.id)
      )
    )
    .where(
      and(
        eq(hrOnboardingDraft.id, draftId),
        eq(hrOnboardingDraft.companyId, ctx.companyId),
        eq(hrOnboardingFile.id, fileId),
        captured ? eq(hrOnboardingFile.sha256, captured.sha256) : undefined,
        captured && 'storageKey' in captured
          ? and(
              eq(hrOnboardingFile.storageKey, captured.storageKey),
              eq(hrOnboardingFile.size, captured.size),
              eq(hrOnboardingFile.mime, captured.mime),
              eq(hrOnboardingFile.kind, captured.kind),
              eq(hrOnboardingFile.filename, captured.filename),
              eq(hrOnboardingFile.createdBy, captured.createdBy),
              eq(hrOnboardingFile.createdAt, captured.createdAt)
            )
          : undefined
      )
    )
    .limit(1);
  if (!current)
    throw new HttpError(
      'Source file changed. Refresh and review it again.',
      409
    );
}
export async function stageOnboardingFile(ctx: HrContext, form: FormData) {
  assertPermission(ctx, 'documents.write');
  const input = z
    .object({
      draftId: z.string().min(1).max(100),
      version: z.coerce.number().int().positive(),
      kind: z.enum(['ipa_worker', 'ipa_employer', 'ipa_unknown', 'passport']),
      slot: z.enum(['primary', 'secondary']).default('primary'),
    })
    .parse(Object.fromEntries(form));
  const draft = await draftFor(ctx, input.draftId);
  if (draft.version !== input.version)
    throw new HttpError('Draft changed. Refresh and retry.', 409);
  if (draft.status !== 'draft')
    throw new HttpError(
      'Completed drafts cannot replace their source file.',
      409
    );
  if ((draft.origin === 'ipa') !== input.kind.startsWith('ipa_'))
    throw new HttpError('Source file type must match this draft.');
  if (input.slot === 'secondary' && draft.origin !== 'ipa')
    throw new HttpError('A second source is available for IPA drafts only.');
  if (form.getAll('file').length !== 1)
    throw new HttpError('Upload exactly one source file.');
  const file = form.get('file');
  validateFile(file, input.kind.startsWith('ipa_'));
  if (!file || typeof file === 'string') throw new HttpError('Select a file.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, file.type);
  const record = {
    id: randomUUID(),
    companyId: ctx.companyId,
    draftId: draft.id,
    kind: input.kind,
    filename: file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180),
    mime: file.type,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    storageKey: randomUUID(),
    createdBy: ctx.userId,
    createdAt: Date.now(),
  };
  const data = JSON.parse(draft.dataJson);
  delete data.ipaReview;
  data.review = {
    identityConfirmed: false,
    applicationConfirmed: false,
    checklistConfirmed: false,
  };
  await writePrivateFile(record.storageKey, bytes);
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      guard({
        table: hrOnboardingDraft,
        column: 'status',
        where: and(
          eq(hrOnboardingDraft.id, draft.id),
          eq(hrOnboardingDraft.companyId, ctx.companyId)
        ),
        require: and(
          eq(hrOnboardingDraft.version, input.version),
          eq(hrOnboardingDraft.status, 'draft')
        )!,
        message: 'Draft changed. Refresh and retry.',
      }),
      q.insert(hrOnboardingFile).values(record),
      q
        .update(hrOnboardingDraft)
        .set({
          ...(input.slot === 'secondary'
            ? { secondarySourceFileId: record.id }
            : { sourceFileId: record.id }),
          dataJson: JSON.stringify(data),
          version: sql`${hrOnboardingDraft.version}+1`,
          updatedAt: Date.now(),
          updatedBy: ctx.userId,
        })
        .where(eq(hrOnboardingDraft.id, draft.id)),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'onboarding',
          entityId: draft.id,
          action: 'onboarding.source_uploaded',
          sensitivity: 'application',
          before: {
            slot: input.slot,
            sourceFileId:
              input.slot === 'secondary'
                ? draft.secondarySourceFileId
                : draft.sourceFileId,
          },
          after: {
            slot: input.slot,
            sourceFileId: record.id,
            filename: record.filename,
            sha256: record.sha256,
          },
          reason: 'Source document preserved for draft resumption',
        })
      ),
    ]);
  } catch (e) {
    await deletePrivateFile(record.storageKey).catch(() => {});
    throw e;
  }
  const { storageKey, ...metadata } = record;
  return metadata;
}
export async function downloadOnboardingFile(
  ctx: HrContext,
  id: string,
  slot: 'primary' | 'secondary' = 'primary'
) {
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'documents.read');
  const draft = await draftFor(ctx, id);
  const fileId =
    slot === 'secondary' ? draft.secondarySourceFileId : draft.sourceFileId;
  if (!fileId) throw new HttpError('No source file saved.', 404);
  const [file] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(
      and(
        eq(hrOnboardingFile.id, fileId),
        eq(hrOnboardingFile.companyId, ctx.companyId),
        eq(hrOnboardingFile.draftId, draft.id)
      )
    )
    .limit(1);
  if (!file) throw new HttpError('Source file not found.', 404);
  const bytes = await readVerifiedOnboardingSource(file);
  await assertOnboardingSourceCurrent(ctx, id, slot, fileId, file);
  await assertCurrentContext(ctx);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': file.mime,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      'Cache-Control': 'private, no-store',
      'X-WorkPass-Onboarding-Source': file.id,
      'X-WorkPass-Onboarding-SHA256': file.sha256,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}

/** Reclassification retains the previous original as an audited source revision. */
export async function reclassifyOnboardingFile(ctx: HrContext, form: FormData) {
  assertPermission(ctx, 'documents.write');
  const draftId = z.string().min(1).max(100).parse(form.get('draftId'));
  const version = z.coerce.number().int().positive().parse(form.get('version'));
  const slot = z
    .enum(['primary', 'secondary'])
    .default('primary')
    .parse(form.get('slot') || undefined);
  const manualKind = z
    .enum(['ipa_worker', 'ipa_employer'])
    .optional()
    .parse(form.get('manualKind') || undefined);
  const draft = await draftFor(ctx, draftId);
  if (draft.version !== version)
    throw new HttpError('Draft changed. Refresh and retry.', 409);
  if (draft.origin !== 'ipa')
    throw new HttpError('Source file type must match this draft.');
  const response = await downloadOnboardingFile(ctx, draft.id, slot);
  if (response.headers.get('Content-Type') !== 'application/pdf')
    throw new HttpError('The saved source is not a PDF.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  validateFileSignature(bytes, 'application/pdf');
  // PDF.js transfers its input to the worker; preserve the original for storage.
  const preview = parseIpaText(await extractPdfText(bytes.slice()));
  if (
    manualKind &&
    preview.kind !== 'ipa_unknown' &&
    manualKind !== preview.kind
  )
    throw new HttpError(
      'Manual classification conflicts with the detected IPA type.'
    );
  const [previous] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(
      and(
        eq(
          hrOnboardingFile.id,
          (slot === 'secondary'
            ? draft.secondarySourceFileId
            : draft.sourceFileId)!
        ),
        eq(hrOnboardingFile.companyId, ctx.companyId),
        eq(hrOnboardingFile.draftId, draft.id)
      )
    )
    .limit(1);
  if (!previous) throw new HttpError('Source file not found.', 404);
  const replacement = new FormData();
  replacement.set('draftId', draft.id);
  replacement.set('version', String(version));
  replacement.set('kind', manualKind ?? preview.kind);
  replacement.set('slot', slot);
  replacement.set(
    'file',
    new File([bytes], previous.filename, { type: 'application/pdf' })
  );
  return stageOnboardingFile(ctx, replacement);
}
