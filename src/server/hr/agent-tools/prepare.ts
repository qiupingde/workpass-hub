import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { atomic } from '@/core/db/atomic';
import { hrAgentProposal } from '@/config/db/hr-agent-schema';
import { isNotificationAction } from '@/config/hr/notification-agent-actions';
import type { HrContext } from '@/config/hr/types';
import {
  applicationSchema,
  assertPermission,
  assignmentSchema,
  permissionGuard,
  personSchema,
  recordSchema,
  siteSchema,
  taskSchema,
  validateAssignment,
} from '@/modules/hr/core';

import { agentAttachment } from '../agent-attachments';
import { AGENT_ACTIONS, describeAgentAction } from '../agent-catalog';
import { prepareNotificationAction } from '../agent-notifications';
import { AgentError } from '../agent-provider';
import {
  permissionKey,
  proposalView,
  scopedConversation,
} from '../agent-store';
import { type HrLocale } from '../error-localization';
import { previewFields } from './preview';
import { actionLabel, Row } from './records';
import { requiredRow, validateRelations } from './relations';

export async function prepareAgentAction(
  ctx: HrContext,
  conversationId: string,
  snapshot: Record<string, unknown>,
  raw: unknown,
  locale: HrLocale,
  attachmentId?: string
) {
  const input = z
    .object({
      action: z.string().max(80),
      data: z.record(z.string(), z.unknown()),
    })
    .strict()
    .parse(raw);
  const spec = AGENT_ACTIONS[input.action];
  describeAgentAction(ctx, input.action); // Permission allowlist, also checked on confirmation.
  for (const field of [
    'companyId',
    'userId',
    'createdBy',
    'updatedBy',
    'version',
    'advanceVersion',
    'idempotencyKey',
    'sourceFileId',
    'permissionKey',
    '__attachmentId',
    '__notificationGuard',
  ])
    if (field in input.data) throw new AgentError('reservedField');
  if (
    ['record.save', 'assignment.save', 'employment.save'].includes(
      input.action
    ) &&
    'id' in input.data
  )
    throw new AgentError('reservedField');
  const data = (
    spec.schema instanceof z.ZodObject ? spec.schema.strict() : spec.schema
  ).parse(input.data) as Record<string, unknown>;
  const old =
    data.id && spec.entity
      ? requiredRow(ctx, snapshot, spec.entity, data.id)
      : null;
  validateRelations(ctx, snapshot, data);
  if (input.action === 'person.save') personSchema.parse({ ...old, ...data });
  if (input.action === 'application.save')
    applicationSchema.parse({ ...old, ...data });
  if (input.action === 'task.save') taskSchema.parse({ ...old, ...data });
  if (input.action === 'site.save') siteSchema.parse({ ...old, ...data });
  if (input.action === 'record.save') {
    recordSchema.parse(data);
    if (data.kind === 'medical') assertPermission(ctx, 'medical.read');
    if (data.kind === 'salary_change') assertPermission(ctx, 'finance.read');
  }
  if (input.action === 'assignment.save') assignmentSchema.parse(data);
  if (input.action === 'time.save') {
    await validateAssignment(
      ctx,
      String(data.personId),
      String(data.siteId),
      String(data.date)
    );
    const minutes = (time: string) =>
      Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const start = data.startTime as string | undefined,
      end = data.endTime as string | undefined;
    if (
      !!start !== !!end ||
      (start &&
        end &&
        (minutes(end) <= minutes(start) ||
          minutes(end) - minutes(start) - Number(data.breakMinutes) !==
            Number(data.normalMinutes) + Number(data.otMinutes)))
    )
      throw new AgentError('invalidTime');
  }
  if (input.action === 'member.save' && !old) {
    const existing = ((snapshot.members ?? []) as Row[]).find(
      (m) => String(m.email).toLowerCase() === String(data.email).toLowerCase()
    );
    if (existing) data.version = existing.version;
  }
  if (input.action === 'person.tags.save') {
    data.version = requiredRow(ctx, snapshot, 'people', data.personId).version;
    for (const tagId of data.tagIds as string[])
      requiredRow(ctx, snapshot, 'tags', tagId);
  }
  if (old) data.version = old.version;
  if (input.action === 'payment.create' || input.action === 'payroll.allocate')
    data.version = requiredRow(
      ctx,
      snapshot,
      'payrolls',
      data.payrollId
    ).version;
  if (input.action === 'payroll.allocate') {
    const advance = requiredRow(ctx, snapshot, 'advances', data.advanceId);
    const payroll = requiredRow(ctx, snapshot, 'payrolls', data.payrollId);
    if (advance.personId !== payroll.personId)
      throw new AgentError('notAllowed', 403);
    data.advanceVersion = advance.version;
  }
  if (input.action === 'onboarding.save') {
    const draft = data.data as Record<string, unknown>;
    draft.review = {
      identityConfirmed: false,
      applicationConfirmed: false,
      checklistConfirmed: false,
    };
    draft.source ??= { kind: 'manual' };
    if (attachmentId && data.origin === 'ipa') {
      assertPermission(ctx, 'documents.write');
      const file = await agentAttachment(ctx, attachmentId, conversationId);
      if (file.kind.startsWith('ipa_')) {
        data.__attachmentId = file.id;
        draft.source = {
          kind: 'ipa',
          filename: file.filename,
          mime: 'application/pdf',
        };
      }
    }
  }
  const notification = isNotificationAction(input.action)
    ? await prepareNotificationAction(ctx, input.action, data, locale)
    : undefined;
  if (notification) {
    for (const key of Object.keys(data)) delete data[key];
    Object.assign(data, notification.data);
  }
  const proposalId = randomUUID();
  if (/^(advance|payroll|payment)\./.test(input.action))
    data.idempotencyKey = 'agent-' + proposalId;
  await scopedConversation(ctx, conversationId);
  const row = {
    id: proposalId,
    companyId: ctx.companyId,
    conversationId,
    userId: ctx.userId,
    permissionKey: permissionKey(ctx),
    action: input.action,
    dataJson: JSON.stringify(data),
    previewJson: JSON.stringify({
      actionLabel: actionLabel(locale, input.action),
      fields:
        notification?.fields ??
        previewFields(locale, snapshot, data, spec.entity),
    }),
    status: 'pending',
    version: 1,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30 * 60_000,
  };
  await atomic((q) => [
    permissionGuard(ctx),
    q.insert(hrAgentProposal).values(row),
  ]);
  return {
    proposal: await proposalView({
      ...row,
      resultJson: null,
      error: null,
      executedAt: null,
    }),
    executed: false,
  };
}
