import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrMembership } from '@/config/db/hr-core-schema';
import {
  hrNotificationBinding as binding,
  hrNotificationDelivery as delivery,
  hrNotificationEndpoint as endpoint,
  hrNotification as notice,
  hrNotificationPreference as pref,
  hrNotificationRule as rule,
} from '@/config/db/hr-notification-schema';
import { NOTIFICATION_KINDS } from '@/config/hr/notification-types';
import type { HrContext } from '@/config/hr/types';
import { auditLogValues } from '@/modules/hr/core';

import { mobileEventKey, mobileNotificationCandidates } from '../mobile-inbox';
import { noticeSessionGuard } from '../notice-session';
import { notificationConfig } from '../notification-provider';
import { profileNoticeGuard } from '../profile-inbox';
import { confirmBinding, startBinding } from './binding';
import { dispatchNotifications } from './delivery';
import { refreshNotifications } from './inbox';
import {
  current,
  endpoints,
  EXPIRY_WINDOW_RULE_KIND,
  hash,
  NotificationError,
  owner,
  permissionGuard,
  permissionKey,
  preferences,
  preferenceSchema,
  rules,
  ruleSchema,
  saveEndpoint,
} from './shared';

export async function notificationCommand(
  input: HrContext,
  action: string,
  raw: Record<string, unknown>,
  profileV1 = false,
  sessionId?: string,
  rosterV2 = false,
  reassignmentV1 = false
) {
  const ctx = await current(input);
  const now = Date.now();
  if (action === 'refresh')
    return refreshNotifications(
      ctx,
      profileV1,
      sessionId,
      rosterV2,
      reassignmentV1
    );
  if (action === 'read' || action === 'acknowledge') {
    const { id } = z
      .object({ id: z.string().min(1).max(100) })
      .strict()
      .parse(raw);
    const candidate = (
      await mobileNotificationCandidates(
        ctx,
        rosterV2,
        profileV1 ? 'reviewer' : undefined,
        reassignmentV1
      )
    ).items.find(
      (x) => hash(ctx.companyId + ctx.userId + mobileEventKey(x)) === id
    );
    if (!candidate) throw new NotificationError('sourceUnavailable', 404);
    const key = permissionKey(ctx);
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      profileNoticeGuard(ctx, candidate),
      q
        .insert(notice)
        .values({
          id,
          companyId: ctx.companyId,
          userId: ctx.userId,
          eventKey: mobileEventKey(candidate),
          permissionKey: key,
          kind: candidate.kind,
          severity: candidate.severity,
          personId: candidate.personId,
          sourceType: candidate.sourceType,
          sourceId: candidate.sourceId,
          dataJson: JSON.stringify(candidate.data),
          readAt: now,
          acknowledgedAt: action === 'acknowledge' ? now : null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [notice.companyId, notice.userId, notice.eventKey],
          set: {
            active: true,
            permissionKey: key,
            dataJson: JSON.stringify(candidate.data),
            readAt: now,
            acknowledgedAt:
              action === 'acknowledge'
                ? now
                : sql`case when ${notice.permissionKey} = ${key} then ${notice.acknowledgedAt} else null end`,
            version: sql`${notice.version}+1`,
            updatedAt: now,
          },
        }),
    ]);
    return { id };
  }
  if (action === 'preferences') {
    const { version, data } = z
      .object({
        version: z.number().int().nonnegative(),
        data: preferenceSchema,
      })
      .strict()
      .parse(raw);
    const old = await preferences(ctx);
    if ((old.row?.version || 0) !== version)
      throw new NotificationError('stale', 409);
    const es = await endpoints(ctx);
    for (const channel of ['email', 'whatsapp'] as const)
      if (
        (data[channel] || (channel === 'email' && data.fallbackEmail)) &&
        !es.some(
          (x: typeof endpoint.$inferSelect) =>
            x.channel === channel && x.status === 'verified' && x.consentAt
        )
      )
        throw new NotificationError('verifyFirst');
    const row = {
      id: old.row?.id || randomUUID(),
      companyId: ctx.companyId,
      userId: ctx.userId,
      dataJson: JSON.stringify(data),
      version: version + 1,
      createdAt: old.row?.createdAt || now,
      updatedAt: now,
    };
    await atomic((q) => [
      permissionGuard(ctx),
      old.row &&
        guard({
          table: pref,
          column: 'dataJson',
          where: eq(pref.id, old.row.id),
          require: eq(pref.version, version),
          message: 'Record changed. Refresh and try again.',
        }),
      old.row
        ? q.update(pref).set(row).where(eq(pref.id, row.id))
        : q.insert(pref).values(row),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'notification',
          entityId: row.id,
          action: 'notification.preferences',
          sensitivity: 'person',
          after: {
            important: data.important,
            digest: data.digest,
            email: data.email,
            whatsapp: data.whatsapp,
          },
          reason: 'Notification preferences saved',
        })
      ),
    ]);
    return { version: row.version };
  }
  if (action === 'rule') {
    if (ctx.role !== 'admin') throw new NotificationError('forbidden', 403);
    const { kind, version, data } = z
      .object({
        kind: z.enum(NOTIFICATION_KINDS),
        version: z.number().int().nonnegative(),
        data: ruleSchema,
      })
      .strict()
      .parse(raw);
    const [old] = await db()
      .select()
      .from(rule)
      .where(and(eq(rule.companyId, ctx.companyId), eq(rule.kind, kind)));
    if ((old?.version || 0) !== version)
      throw new NotificationError('stale', 409);
    const previous =
      kind === 'expiry'
        ? (await rules(ctx)).find((entry) => entry.kind === 'expiry')?.data
        : undefined;
    const savedData = {
      ...data,
      ...(kind === 'expiry' &&
      data.expiryWindowDays === undefined &&
      previous?.expiryWindowDays !== undefined
        ? { expiryWindowDays: previous.expiryWindowDays }
        : {}),
    };
    const { expiryWindowDays, ...compatibleData } = savedData;
    for (const uid of data.recipients) {
      const [member] = await db()
        .select()
        .from(hrMembership)
        .where(
          and(
            eq(hrMembership.companyId, ctx.companyId),
            eq(hrMembership.userId, uid),
            eq(hrMembership.active, true)
          )
        );
      if (!member) throw new NotificationError('forbidden', 403);
    }
    const row = {
      id: old?.id || randomUUID(),
      companyId: ctx.companyId,
      kind,
      dataJson: JSON.stringify(compatibleData),
      version: version + 1,
      updatedAt: now,
    };
    await atomic((q) => [
      permissionGuard(ctx),
      old &&
        guard({
          table: rule,
          column: 'dataJson',
          where: eq(rule.id, old.id),
          require: eq(rule.version, version),
          message: 'Record changed. Refresh and try again.',
        }),
      old
        ? q.update(rule).set(row).where(eq(rule.id, row.id))
        : q.insert(rule).values(row),
      kind === 'expiry' &&
        expiryWindowDays !== undefined &&
        q
          .insert(rule)
          .values({
            id: randomUUID(),
            companyId: ctx.companyId,
            kind: EXPIRY_WINDOW_RULE_KIND,
            dataJson: JSON.stringify({ days: expiryWindowDays }),
            version: 1,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [rule.companyId, rule.kind],
            set: {
              dataJson: JSON.stringify({ days: expiryWindowDays }),
              version: sql`${rule.version}+1`,
              updatedAt: now,
            },
          }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'notification',
          entityId: row.id,
          action: 'notification.rule',
          sensitivity: 'admin',
          after: { kind, ...savedData },
          reason: 'Company notification rule changed',
        })
      ),
    ]);
    return { id: row.id };
  }
  if (action === 'endpoint.save') {
    const x = z
      .object({
        channel: z.enum(['email', 'whatsapp']),
        address: z.string().min(1).max(254),
        consent: z.boolean(),
      })
      .strict()
      .parse(raw);
    const r = await saveEndpoint(ctx, x.channel, x.address, x.consent);
    return { id: r.id, masked: r.masked, status: r.status };
  }
  if (action === 'endpoint.pause') {
    const { channel } = z
      .object({ channel: z.enum(['email', 'whatsapp']) })
      .strict()
      .parse(raw);
    await atomic((q) => [
      permissionGuard(ctx),
      q
        .update(endpoint)
        .set({
          status: 'paused',
          consentAt: null,
          version: sql`${endpoint.version}+1`,
          updatedAt: now,
        })
        .where(and(owner(endpoint, ctx), eq(endpoint.channel, channel))),
      q
        .update(binding)
        .set({ status: 'cancelled', updatedAt: now })
        .where(and(owner(binding, ctx), eq(binding.channel, channel))),
      q
        .update(delivery)
        .set({ status: 'cancelled', reason: 'paused', updatedAt: now })
        .where(
          and(
            owner(delivery, ctx),
            eq(delivery.channel, channel),
            eq(delivery.status, 'queued')
          )
        ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'notification',
          entityId: ctx.userId,
          action: 'notification.paused',
          sensitivity: 'person',
          after: { channel },
          reason: 'Recipient paused notifications',
        })
      ),
    ]);
    return { paused: true };
  }
  if (action === 'binding.start') return startBinding(ctx, raw);
  if (action === 'binding.confirm') return confirmBinding(ctx, raw);
  if (action === 'test') {
    const { channel } = z
      .object({ channel: z.enum(['email', 'whatsapp']) })
      .strict()
      .parse(raw);
    const config = notificationConfig();
    if (!config.channels[channel].ready)
      throw new NotificationError('notConfigured', 503);
    const ep = (await endpoints(ctx)).find(
      (x: typeof endpoint.$inferSelect) =>
        x.channel === channel && x.status === 'verified' && x.consentAt
    );
    if (!ep) throw new NotificationError('verifyFirst');
    const id = randomUUID();
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(delivery).values({
        id,
        companyId: ctx.companyId,
        userId: ctx.userId,
        eventKey: id,
        endpointId: ep.id,
        permissionKey: permissionKey(ctx),
        channel,
        kind: 'test',
        dataJson: JSON.stringify({ ids: [] }),
        nextAttemptAt: now,
        createdAt: now,
        updatedAt: now,
      }),
    ]);
    await dispatchNotifications(ctx, { id });
    return { id };
  }
  throw new NotificationError('invalidAction');
}
