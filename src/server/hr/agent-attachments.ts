import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrAgentAttachment } from '@/config/db/hr-agent-schema';
import type { HrContext } from '@/config/hr/types';
import { assertPermission, permissionGuard } from '@/modules/hr/core';
import { parseIpaText } from '@/modules/hr/ipa-parser';

import { AgentError } from './agent-provider';
import { permissionKey, scopedConversation } from './agent-store';
import { readPrivateFile, writePrivateFile, deletePrivateFile } from './private-files';
import { HttpError } from './http';
import { extractPdfText, validateFile, validateFileSignature } from './pdf';

export async function agentAttachment(
  ctx: HrContext,
  id: string,
  conversationId: string
) {
  assertPermission(ctx, 'documents.read');
  await scopedConversation(ctx, conversationId);
  const [row] = await db()
    .select()
    .from(hrAgentAttachment)
    .where(
      and(
        eq(hrAgentAttachment.id, id),
        eq(hrAgentAttachment.companyId, ctx.companyId),
        eq(hrAgentAttachment.userId, ctx.userId),
        eq(hrAgentAttachment.conversationId, conversationId),
        eq(hrAgentAttachment.permissionKey, permissionKey(ctx))
      )
    )
    .limit(1);
  if (!row || row.expiresAt < Date.now())
    throw new AgentError('attachmentMissing', 404);
  return row;
}
export async function uploadAgentAttachment(
  ctx: HrContext,
  conversationId: string,
  file: File
) {
  assertPermission(ctx, 'documents.read');
  assertPermission(ctx, 'documents.write');
  await scopedConversation(ctx, conversationId);
  validateFile(file, true);
  const bytes = new Uint8Array(await file.arrayBuffer());
  validateFileSignature(bytes, 'application/pdf');
  const text = await extractPdfText(bytes.slice());
  const preview = parseIpaText(text);
  const row = {
    id: randomUUID(),
    companyId: ctx.companyId,
    conversationId,
    userId: ctx.userId,
    permissionKey: permissionKey(ctx),
    filename: file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180),
    storageKey: randomUUID(),
    size: bytes.length,
    kind: preview.kind,
    text,
    fieldsJson: JSON.stringify(preview.fields),
    createdAt: Date.now(),
    expiresAt: Date.now() + 7 * 86400000,
  };
  await writePrivateFile(row.storageKey, bytes);
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrAgentAttachment).values(row),
    ]);
  } catch (error) {
    await deletePrivateFile(row.storageKey).catch(() => {});
    throw error;
  }
  return {
    id: row.id,
    filename: row.filename,
    kind: row.kind,
    size: row.size,
    expiresAt: row.expiresAt,
  };
}
export async function attachmentFile(
  row: typeof hrAgentAttachment.$inferSelect
) {
  const bytes = await readPrivateFile(row.storageKey).catch(() => {
    throw new HttpError('Source file unavailable.', 404);
  });
  return new File([bytes], row.filename, { type: 'application/pdf' });
}
