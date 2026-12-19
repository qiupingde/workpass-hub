import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrAgentConversation,
  hrAgentProposal,
  hrAgentSettings,
} from '@/config/db/hr-agent-schema';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrNotificationBinding } from '@/config/db/hr-notification-schema';
import type {
  AgentConversation,
  AgentMessage,
  AgentProposal,
  AgentStatus,
} from '@/config/hr/agent-types';
import type { HrContext } from '@/config/hr/types';
import { getAllConfigs } from '@/modules/config/service';
import { auditLogValues, permissionGuard } from '@/modules/hr/core';
import { decryptSecret, encryptSecret } from '@/lib/crypto';
import { redactAgentContacts } from '@/lib/hr-agent-privacy';

import { codexTrialAllowed } from './agent-codex';
import { AgentError, DEEPSEEK_MODELS } from './agent-provider';

export const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const permissionKey = (ctx: HrContext) =>
  fingerprint([ctx.membershipId, ctx.role, [...ctx.permissions].sort()]);
const conversationWhere = (ctx: HrContext, id: string) =>
  and(
    eq(hrAgentConversation.id, id),
    eq(hrAgentConversation.companyId, ctx.companyId),
    eq(hrAgentConversation.userId, ctx.userId),
    eq(hrAgentConversation.permissionKey, permissionKey(ctx))
  );
export async function agentConfiguration(ctx: HrContext) {
  const [settings] = await db()
    .select()
    .from(hrAgentSettings)
    .where(eq(hrAgentSettings.companyId, ctx.companyId));
  const shared = await getAllConfigs();
  // Never send another provider's API key to DeepSeek.
  const platformKey =
    shared.deepseek_api_key ||
    process.env.DEEPSEEK_API_KEY ||
    (/^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/.test(
      shared.openai_base_url ?? ''
    )
      ? shared.openai_api_key
      : '') ||
    '';
  const localKey = settings?.encryptedKey
    ? await decryptSecret(settings.encryptedKey)
    : '';
  const provider =
    process.env.HR_AGENT_PROVIDER === 'codex' ? 'codex' : 'deepseek';
  const apiKey = platformKey || (settings?.enabled ? localKey || '' : '');
  const model =
    provider === 'codex'
      ? 'gpt-6-luna'
      : process.env.HR_DEEPSEEK_MODEL || settings?.model || 'deepseek-flash';
  const ready =
    process.env.HR_AGENT_ENABLED !== 'false' &&
    (provider === 'codex' ? codexTrialAllowed(ctx.userId) : !!apiKey);
  const status: AgentStatus = { ready, enabled: ready };
  return { apiKey, model, provider, status };
}
export async function saveAgentConfiguration(ctx: HrContext, raw: unknown) {
  if (ctx.role !== 'admin') throw new AgentError('notAllowed', 403);
  const data = z
    .object({
      enabled: z.boolean(),
      source: z.enum(['company', 'platform']),
      model: z.enum(DEEPSEEK_MODELS),
      apiKey: z.string().trim().max(1000).optional(),
      removeKey: z.boolean().default(false),
      version: z.number().int().nonnegative(),
    })
    .strict()
    .parse(raw);
  const [old] = await db()
    .select()
    .from(hrAgentSettings)
    .where(eq(hrAgentSettings.companyId, ctx.companyId));
  if ((old?.version ?? 0) !== data.version)
    throw new AgentError('changed', 409);
  if (data.apiKey && !process.env.CONFIG_ENCRYPTION_KEY)
    throw new AgentError('encryptionRequired', 503);
  const encryptedKey = data.removeKey
    ? ''
    : data.apiKey
      ? await encryptSecret(data.apiKey)
      : old?.encryptedKey || '';
  const config = await agentConfiguration(ctx);
  if (data.enabled && data.source === 'platform' && !config.apiKey)
    throw new AgentError('notConfigured', 503);
  if (data.enabled && data.source === 'company' && !encryptedKey)
    throw new AgentError('notConfigured', 503);
  const row = {
    companyId: ctx.companyId,
    enabled: data.enabled,
    source: data.source,
    model: data.model,
    protocol: 'chat',
    baseUrl: 'https://api.deepseek.com',
    encryptedKey,
    version: (old?.version ?? 0) + 1,
    updatedBy: ctx.userId,
    updatedAt: Date.now(),
  };
  await atomic((q) => [
    permissionGuard(ctx),
    old &&
      guard({
        table: hrAgentSettings,
        column: 'companyId',
        where: eq(hrAgentSettings.companyId, ctx.companyId),
        require: eq(hrAgentSettings.version, data.version),
        message: 'Record changed. Refresh and try again.',
      }),
    old
      ? q
          .update(hrAgentSettings)
          .set(row)
          .where(eq(hrAgentSettings.companyId, ctx.companyId))
      : q.insert(hrAgentSettings).values(row),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'agent',
        entityId: ctx.companyId,
        action: 'agent.settings_updated',
        sensitivity: 'company',
        before: old
          ? { enabled: old.enabled, source: old.source, model: old.model }
          : null,
        after: {
          enabled: row.enabled,
          source: row.source,
          model: row.model,
          keyChanged: !!data.apiKey || data.removeKey,
        },
      })
    ),
  ]);
  return (await agentConfiguration(ctx)).status;
}
export async function scopedConversation(ctx: HrContext, id: string) {
  const [row] = await db()
    .select()
    .from(hrAgentConversation)
    .where(conversationWhere(ctx, id))
    .limit(1);
  if (!row) throw new AgentError('conversationMissing', 404);
  return row;
}
export async function listConversations(ctx: HrContext) {
  const rows = await db()
    .select({
      id: hrAgentConversation.id,
      title: hrAgentConversation.title,
      updatedAt: hrAgentConversation.updatedAt,
    })
    .from(hrAgentConversation)
    .where(
      and(
        eq(hrAgentConversation.companyId, ctx.companyId),
        eq(hrAgentConversation.userId, ctx.userId),
        eq(hrAgentConversation.permissionKey, permissionKey(ctx))
      )
    )
    .orderBy(desc(hrAgentConversation.updatedAt))
    .limit(30);
  return rows.map((row: { id: string; title: string; updatedAt: number }) => ({
    ...row,
    title: redactAgentContacts(row.title),
  }));
}
export async function createConversation(ctx: HrContext, title: string) {
  const row = {
    id: randomUUID(),
    companyId: ctx.companyId,
    userId: ctx.userId,
    permissionKey: permissionKey(ctx),
    title: redactAgentContacts(title).slice(0, 80),
    messagesJson: '[]',
    status: 'idle',
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await atomic((q) => [
    permissionGuard(ctx),
    q.insert(hrAgentConversation).values(row),
  ]);
  return conversationView(ctx, row.id);
}
export async function proposalView(
  row: typeof hrAgentProposal.$inferSelect
): Promise<AgentProposal> {
  const result = row.resultJson ? JSON.parse(row.resultJson) : undefined;
  if (result?.bindingEncrypted) {
    const plain = await decryptSecret(result.bindingEncrypted);
    delete result.bindingEncrypted;
    if (plain) {
      const binding = JSON.parse(plain);
      if (binding.expiresAt > Date.now()) {
        const [active] = await db()
          .select({ id: hrNotificationBinding.id })
          .from(hrNotificationBinding)
          .where(
            and(
              eq(hrNotificationBinding.id, binding.id),
              eq(hrNotificationBinding.companyId, row.companyId),
              eq(hrNotificationBinding.userId, row.userId),
              inArray(hrNotificationBinding.status, ['pending', 'received']),
              sql`${hrNotificationBinding.expiresAt}>=${Date.now()}`
            )
          );
        if (active) result.notificationBinding = binding;
      }
    }
  }
  return {
    id: row.id,
    conversationId: row.conversationId,
    action: row.action,
    status: row.status as AgentProposal['status'],
    version: row.version,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    preview: JSON.parse(row.previewJson),
    ...(result ? { result } : {}),
    ...(row.error ? { error: row.error } : {}),
  };
}
export async function conversationView(
  ctx: HrContext,
  id: string
): Promise<AgentConversation> {
  const row = await scopedConversation(ctx, id);
  const proposals = await db()
    .select()
    .from(hrAgentProposal)
    .where(
      and(
        eq(hrAgentProposal.conversationId, row.id),
        eq(hrAgentProposal.companyId, ctx.companyId),
        eq(hrAgentProposal.userId, ctx.userId),
        eq(hrAgentProposal.permissionKey, permissionKey(ctx))
      )
    )
    .orderBy(desc(hrAgentProposal.createdAt));
  return {
    id: row.id,
    title: redactAgentContacts(row.title),
    status:
      row.status === 'running' && row.updatedAt < Date.now() - 300000
        ? 'interrupted'
        : row.status,
    version: row.version,
    updatedAt: row.updatedAt,
    messages: (JSON.parse(row.messagesJson) as AgentMessage[]).map((m) => ({
      ...m,
      text: redactAgentContacts(m.text),
    })),
    proposals: await Promise.all(proposals.map(proposalView)),
  };
}
export async function scopedProposal(ctx: HrContext, id: string) {
  const [row] = await db()
    .select()
    .from(hrAgentProposal)
    .where(
      and(
        eq(hrAgentProposal.id, id),
        eq(hrAgentProposal.companyId, ctx.companyId),
        eq(hrAgentProposal.userId, ctx.userId),
        eq(hrAgentProposal.permissionKey, permissionKey(ctx))
      )
    )
    .limit(1);
  if (!row) throw new AgentError('proposalMissing', 404);
  await scopedConversation(ctx, row.conversationId);
  return row;
}
export async function cancelProposal(
  ctx: HrContext,
  id: string,
  version: number
) {
  const row = await scopedProposal(ctx, id);
  if (row.status === 'cancelled') return proposalView(row);
  if (row.status !== 'pending') throw new AgentError('proposalLocked', 409);
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: hrAgentProposal,
      column: 'companyId',
      where: eq(hrAgentProposal.id, row.id),
      require: and(
        eq(hrAgentProposal.status, 'pending'),
        eq(hrAgentProposal.version, version)
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    q
      .update(hrAgentProposal)
      .set({
        status: 'cancelled',
        version: sql`${hrAgentProposal.version} + 1`,
      })
      .where(eq(hrAgentProposal.id, row.id)),
  ]);
  return proposalView(await scopedProposal(ctx, row.id));
}
