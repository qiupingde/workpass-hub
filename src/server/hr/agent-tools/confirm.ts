import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAgentProposal } from '@/config/db/hr-agent-schema';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import type { AgentReference } from '@/config/hr/agent-types';
import { isNotificationAction } from '@/config/hr/notification-agent-actions';
import type { HrContext } from '@/config/hr/types';
import {
  auditLogValues,
  coreCommand,
  permissionGuard,
} from '@/modules/hr/core';
import { onboardingCommand } from '@/modules/hr/onboarding';
import { operationsCommand } from '@/modules/hr/operations';

import { agentAttachment, attachmentFile } from '../agent-attachments';
import { AGENT_ACTIONS, describeAgentAction } from '../agent-catalog';
import { executeNotificationAction } from '../agent-notifications';
import { AgentError } from '../agent-provider';
import { proposalView, scopedProposal } from '../agent-store';
import { localizeHrError, type HrLocale } from '../error-localization';
import { stageOnboardingFile } from '../onboarding-files';
import { actionLabel, agentSnapshot, label, sourceTypes } from './records';
import { requiredRow, validateRelations } from './relations';

/** Compensates an assistant onboarding.save whose source file could not be
 * staged: a new draft is removed, an existing draft returns to its previous
 * content. Guards ensure nobody changed the draft in between. */
async function revertOnboardingDraft(
  ctx: HrContext,
  saved: { id: string; version: number },
  before: typeof hrOnboardingDraft.$inferSelect | null,
  proposalId: string
) {
  const unchanged = and(
    eq(hrOnboardingDraft.version, saved.version),
    eq(hrOnboardingDraft.status, 'draft'),
    before
      ? sql`${hrOnboardingDraft.sourceFileId} is ${before.sourceFileId}`
      : sql`${hrOnboardingDraft.sourceFileId} is null`
  )!;
  const where = and(
    eq(hrOnboardingDraft.id, saved.id),
    eq(hrOnboardingDraft.companyId, ctx.companyId)
  )!;
  const restored = before && {
    step: before.step,
    dataJson: before.dataJson,
    version: saved.version + 1,
    updatedBy: ctx.userId,
    updatedAt: Date.now(),
  };
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: hrOnboardingDraft,
      column: 'companyId',
      where,
      require: unchanged,
      message: 'Draft changed. Refresh and retry.',
    }),
    restored
      ? q.update(hrOnboardingDraft).set(restored).where(where)
      : q.delete(hrOnboardingDraft).where(where),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'onboarding',
        entityId: saved.id,
        action: 'onboarding.save.reverted',
        before: { id: saved.id, version: saved.version },
        after: restored
          ? { id: saved.id, version: restored.version, step: restored.step }
          : null,
        reason: `Assistant proposal ${proposalId}: source file could not be stored`,
        sensitivity: 'application',
      })
    ),
  ]);
}

export async function confirmAgentAction(
  ctx: HrContext,
  id: string,
  version: number,
  locale: HrLocale
) {
  const row = await scopedProposal(ctx, id);
  if (row.status === 'completed') return proposalView(row);
  if (row.status !== 'pending') throw new AgentError('proposalLocked', 409);
  if (row.expiresAt < Date.now()) throw new AgentError('proposalExpired', 409);
  describeAgentAction(ctx, row.action);
  const data = JSON.parse(row.dataJson) as Record<string, unknown>;
  const attachment = data.__attachmentId
    ? await agentAttachment(
        ctx,
        String(data.__attachmentId),
        row.conversationId
      )
    : null;
  delete data.__attachmentId;
  const snapshot = isNotificationAction(row.action)
    ? {}
    : await agentSnapshot(ctx);
  validateRelations(ctx, snapshot, data);
  if (data.id && AGENT_ACTIONS[row.action].entity)
    requiredRow(ctx, snapshot, AGENT_ACTIONS[row.action].entity!, data.id);
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: hrAgentProposal,
      column: 'companyId',
      where: eq(hrAgentProposal.id, row.id),
      require: and(
        eq(hrAgentProposal.status, 'pending'),
        eq(hrAgentProposal.version, version),
        sql`${hrAgentProposal.expiresAt} >= ${Date.now()}`
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    q
      .update(hrAgentProposal)
      .set({
        status: 'executing',
        version: sql`${hrAgentProposal.version} + 1`,
      })
      .where(eq(hrAgentProposal.id, row.id)),
  ]);
  let businessCompleted = false;
  try {
    const stagesSource = !!attachment && row.action === 'onboarding.save';
    // Read the retained original before any business write: a missing source
    // fails the proposal cleanly instead of saving a draft that claims it.
    const sourceFile = stagesSource
      ? await attachmentFile(attachment!).catch(() => {
          throw new AgentError('attachmentMissing', 404);
        })
      : null;
    const draftBefore =
      stagesSource && typeof data.id === 'string'
        ? (
            await db()
              .select()
              .from(hrOnboardingDraft)
              .where(
                and(
                  eq(hrOnboardingDraft.id, data.id),
                  eq(hrOnboardingDraft.companyId, ctx.companyId)
                )
              )
          )[0]
        : null;
    const result = isNotificationAction(row.action)
      ? await executeNotificationAction(ctx, row.action, data)
      : row.action.startsWith('onboarding.')
        ? await onboardingCommand(ctx, row.action, data)
        : /^(time|advance|payroll|payment)\./.test(row.action)
          ? await operationsCommand(ctx, row.action, data)
          : await coreCommand(ctx, row.action, data);
    businessCompleted = true;
    if (stagesSource) {
      const draft = result as { id: string; version: number };
      const form = new FormData();
      form.set('draftId', draft.id);
      form.set('version', String(draft.version));
      form.set('kind', attachment!.kind);
      form.set('file', sourceFile!);
      try {
        await stageOnboardingFile(ctx, form);
      } catch (stagingError) {
        // Draft save and file staging cannot share one transaction, so undo
        // the draft write; the chat attachment stays for a new proposal.
        await revertOnboardingDraft(ctx, draft, draftBefore ?? null, row.id);
        businessCompleted = false;
        throw stagingError;
      }
    }
    const resultId = String((result as { id?: string }).id ?? '');
    const entity =
      (['advance.disburse', 'advance.refund'].includes(row.action)
        ? 'payments'
        : AGENT_ACTIONS[row.action].entity) ||
      (row.action === 'advance.create'
        ? 'advances'
        : row.action === 'payroll.create'
          ? 'payrolls'
          : row.action === 'payment.create'
            ? 'payments'
            : row.action === 'payroll.allocate'
              ? 'allocations'
              : '');
    const reference: AgentReference | undefined = isNotificationAction(
      row.action
    )
      ? (result as { reference: AgentReference }).reference
      : resultId
        ? {
            type:
              row.action === 'onboarding.save'
                ? 'onboarding'
                : sourceTypes[entity] || row.action.split('.')[0],
            id: resultId,
            label: actionLabel(locale, row.action),
          }
        : undefined;
    const output = {
      id: resultId,
      reference,
      ...(isNotificationAction(row.action) &&
      (result as Record<string, unknown>).bindingEncrypted
        ? {
            bindingEncrypted: (result as Record<string, unknown>)
              .bindingEncrypted,
          }
        : {}),
    };
    await atomic((q) => [
      q
        .update(hrAgentProposal)
        .set({
          status: 'completed',
          resultJson: JSON.stringify(output),
          executedAt: Date.now(),
          version: sql`${hrAgentProposal.version} + 1`,
        })
        .where(eq(hrAgentProposal.id, row.id)),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'agent',
          entityId: row.id,
          action: 'agent.action_confirmed',
          personId: typeof data.personId === 'string' ? data.personId : null,
          sensitivity: /^(advance|payroll|payment)\./.test(row.action)
            ? 'finance'
            : 'person',
          after: {
            action: row.action,
            conversationId: row.conversationId,
            resultId,
          },
          reason: 'Confirmed in assistant',
        })
      ),
    ]);
  } catch (error) {
    // Never report a failed business write when only result recording failed.
    // An executing proposal stays locked until its actual outcome is inspected.
    if (businessCompleted) throw new AgentError('executionNeedsReview', 409);
    const message =
      error instanceof AgentError
        ? label(locale, 'error.' + error.key)
        : localizeHrError(error, locale);
    await atomic((q) => [
      q
        .update(hrAgentProposal)
        .set({
          status: 'failed',
          error: message,
          version: sql`${hrAgentProposal.version} + 1`,
        })
        .where(eq(hrAgentProposal.id, row.id)),
    ]);
  }
  return proposalView(await scopedProposal(ctx, row.id));
}
