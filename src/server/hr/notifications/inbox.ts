import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import {
  hrNotificationBinding as binding,
  hrNotificationDelivery as delivery,
  hrNotificationEndpoint as endpoint,
  hrNotification as notice,
} from '@/config/db/hr-notification-schema';
import {
  type NotificationChannel,
  type NotificationKind,
  type NotificationView,
} from '@/config/hr/notification-types';
import type { HrContext } from '@/config/hr/types';
import { isolatedLeaveReassignmentEnabled } from '@/modules/hr/leave-management/reassignment-gate';

import { mobileEventKey, mobileNotificationCandidates } from '../mobile-inbox';
import { noticeSessionGuard } from '../notice-session';
import { notificationConfig } from '../notification-provider';
import { profileNoticeGuard } from '../profile-inbox';
import { queueNotifications } from './delivery';
import {
  current,
  endpoints,
  hash,
  NotificationError,
  owned,
  owner,
  permissionGuard,
  permissionKey,
  preferences,
  rules,
} from './shared';

export async function refreshNotifications(
  input: HrContext,
  profileV1 = false,
  sessionId?: string,
  rosterV2 = false,
  reassignmentV1 = false
) {
  const ctx = await current(input);
  const candidates = await mobileNotificationCandidates(
    ctx,
    rosterV2,
    profileV1 ? 'reviewer' : undefined,
    reassignmentV1
  );
  const key = permissionKey(ctx),
    now = Date.now();
  const active = await db()
    .select()
    .from(notice)
    .where(and(owner(notice, ctx), eq(notice.active, true)));
  const keys = new Set(candidates.items.map(mobileEventKey));
  const stale = active.filter((r: typeof notice.$inferSelect) => {
    // This projection includes reviewer profile notices only when opted in;
    // employee profile results and future profile formats are outside it.
    const reassignment = [
      'leave_reassignment',
      'leave_reassignment_owner',
    ].includes(r.sourceType);
    const evaluated = reassignment
      ? reassignmentV1 &&
        isolatedLeaveReassignmentEnabled() &&
        !(r.sourceType === 'leave_reassignment'
          ? candidates.reviewerTruncated
          : candidates.ownerTruncated)
      : r.kind !== 'profile' ||
        (profileV1 && r.sourceType === 'profile_review');
    return r.permissionKey !== key || (evaluated && !keys.has(r.eventKey));
  });
  for (let i = 0; i < stale.length; i += 40)
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      ...stale
        .slice(i, i + 40)
        .map((r: typeof notice.$inferSelect) =>
          q
            .update(notice)
            .set({ active: false, updatedAt: now })
            .where(eq(notice.id, r.id))
        ),
    ]);
  const existing = new Map<string, typeof notice.$inferSelect>(
    active.map((r: typeof notice.$inferSelect) => [r.eventKey, r])
  );
  const changed = candidates.items.filter((candidate) => {
    const row = existing.get(mobileEventKey(candidate));
    return (
      !row ||
      row.permissionKey !== key ||
      row.dataJson !== JSON.stringify(candidate.data)
    );
  });
  for (let i = 0; i < changed.length; i += 40)
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      ...changed.slice(i, i + 40).map((x) =>
        q
          .insert(notice)
          .values({
            id: hash(ctx.companyId + ctx.userId + mobileEventKey(x)),
            companyId: ctx.companyId,
            userId: ctx.userId,
            permissionKey: key,
            eventKey: mobileEventKey(x),
            kind: x.kind,
            severity: x.severity,
            personId: x.personId,
            sourceType: x.sourceType,
            sourceId: x.sourceId,
            dataJson: JSON.stringify(x.data),
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [notice.companyId, notice.userId, notice.eventKey],
            set: {
              active: true,
              permissionKey: key,
              dataJson: JSON.stringify(x.data),
              readAt: sql`case when ${notice.permissionKey} = ${key} then ${notice.readAt} else null end`,
              acknowledgedAt: sql`case when ${notice.permissionKey} = ${key} then ${notice.acknowledgedAt} else null end`,
              updatedAt: now,
            },
          })
      ),
    ]);
  await atomic(() => [
    permissionGuard(ctx),
    noticeSessionGuard(ctx, sessionId),
  ]);
  await queueNotifications(ctx);
  return { count: candidates.items.length };
}

export async function notificationView(
  input: HrContext,
  options: {
    id?: string;
    page?: number;
    filter?: string;
    search?: string;
    kind?: string;
    fresh?: boolean;
    profileV1?: boolean;
    sessionId?: string;
    rosterV2?: boolean;
    reassignmentV1?: boolean;
  } = {}
): Promise<NotificationView> {
  const ctx = await current(input);
  let [rows, prefs, ep, rs, bs, ds] = await Promise.all([
    owned(notice, ctx),
    preferences(ctx),
    endpoints(ctx),
    rules(ctx),
    owned(binding, ctx),
    db()
      .select()
      .from(delivery)
      .where(owner(delivery, ctx))
      .orderBy(desc(delivery.createdAt))
      .limit(50),
  ]);
  // Revalidate against CURRENT role/site/date/source data, including queued notices created before revocation.
  const candidates = await mobileNotificationCandidates(
    ctx,
    options.rosterV2 === true,
    options.profileV1 ? 'reviewer' : undefined,
    options.reassignmentV1 === true
  );
  const valid = new Set(candidates.items.map(mobileEventKey));
  if (options.fresh) {
    const old = new Map<string, typeof notice.$inferSelect>(
      rows.map((x: typeof notice.$inferSelect) => [x.eventKey, x])
    );
    rows = candidates.items.map((x) => {
      const previous = old.get(mobileEventKey(x));
      return {
        ...(previous?.permissionKey === permissionKey(ctx) ? previous : {}),
        id: hash(ctx.companyId + ctx.userId + mobileEventKey(x)),
        companyId: ctx.companyId,
        userId: ctx.userId,
        permissionKey: permissionKey(ctx),
        eventKey: mobileEventKey(x),
        kind: x.kind,
        severity: x.severity,
        personId: x.personId,
        sourceType: x.sourceType,
        sourceId: x.sourceId,
        dataJson: JSON.stringify(x.data),
        active: true,
        version: previous?.version || 1,
        createdAt: previous?.createdAt || x.occurredAt || 0,
        updatedAt: previous?.updatedAt || x.occurredAt || 0,
        readAt:
          previous?.permissionKey === permissionKey(ctx)
            ? previous.readAt
            : null,
        acknowledgedAt:
          previous?.permissionKey === permissionKey(ctx)
            ? previous.acknowledgedAt
            : null,
      };
    });
  }
  const visible = rows.filter(
    (x: typeof notice.$inferSelect) =>
      x.active &&
      x.permissionKey === permissionKey(ctx) &&
      valid.has(x.eventKey)
  );
  const filtered = visible
    .filter(
      (x: typeof notice.$inferSelect) =>
        (!options.id || x.id === options.id) &&
        (!options.kind || x.kind === options.kind) &&
        (options.filter !== 'unread' || !x.readAt) &&
        (options.filter !== 'important' || x.severity === 'important') &&
        (!options.search ||
          x.dataJson.toLowerCase().includes(options.search.toLowerCase()))
    )
    .sort(
      (a: typeof notice.$inferSelect, b: typeof notice.$inferSelect) =>
        Number(b.severity === 'important') -
          Number(a.severity === 'important') ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id)
    );
  for (const channel of ['email', 'whatsapp'] as const)
    if (
      !ep.some(
        (x: typeof endpoint.$inferSelect) =>
          x.channel === channel && x.status === 'verified' && x.consentAt
      )
    ) {
      prefs.data[channel] = false;
      if (channel === 'email') prefs.data.fallbackEmail = false;
    }
  await atomic(() => [
    permissionGuard(ctx),
    noticeSessionGuard(ctx, options.sessionId),
  ]);
  const pages = Math.max(1, Math.ceil(filtered.length / 20)),
    page = Math.min(Math.max(options.page || 1, 1), pages);
  const config = notificationConfig();
  return {
    ...(options.reassignmentV1 === true && isolatedLeaveReassignmentEnabled()
      ? {
          reassignmentReviewerTruncated: candidates.reviewerTruncated,
          reassignmentOwnerTruncated: candidates.ownerTruncated,
        }
      : {}),
    items: filtered
      .slice((page - 1) * 20, page * 20)
      .map((x: typeof notice.$inferSelect) => ({
        id: x.id,
        kind: x.kind as NotificationKind | 'leave' | 'profile',
        severity: x.severity as 'normal' | 'important',
        sourceType: x.sourceType,
        sourceId: x.sourceId,
        createdAt: x.createdAt,
        readAt: x.readAt,
        acknowledgedAt: x.acknowledgedAt,
        active: x.active,
        version: x.version,
        data: JSON.parse(x.dataJson),
      })),
    total: filtered.length,
    unread: visible.filter((x: typeof notice.$inferSelect) => !x.readAt).length,
    page,
    pages,
    preference: prefs.data,
    preferenceVersion: prefs.row?.version || 0,
    endpoints: ep.map((x: typeof endpoint.$inferSelect) => ({
      id: x.id,
      channel: x.channel as NotificationChannel,
      masked: x.masked,
      status: x.status,
      verifiedAt: x.verifiedAt,
      consentAt: x.consentAt,
      version: x.version,
    })),
    bindings: bs
      .filter(
        (x: typeof binding.$inferSelect) =>
          ['pending', 'received'].includes(x.status) &&
          x.expiresAt > Date.now() &&
          x.permissionKey === permissionKey(ctx)
      )
      .map((x: typeof binding.$inferSelect) => ({
        id: x.id,
        channel: x.channel as NotificationChannel,
        status: x.status,
        masked: x.masked,
        expiresAt: x.expiresAt,
      })),
    rules:
      ctx.role === 'admin'
        ? rs
        : rs.map((x) => ({ ...x, data: { ...x.data, recipients: [] } })),
    deliveries: ds
      .filter(
        (x: typeof delivery.$inferSelect) =>
          x.permissionKey === permissionKey(ctx)
      )
      .map((x: typeof delivery.$inferSelect) => ({
        id: x.id,
        channel: x.channel,
        kind: x.kind,
        status: x.status,
        reason: x.reason,
        createdAt: x.createdAt,
        attempts: x.attempts,
      })),
    mode: config.mode,
    channels: config.channels,
    canManage: ctx.role === 'admin',
  };
}

export async function notificationSource(
  input: HrContext,
  id: string,
  profileV1 = false,
  sessionId?: string,
  rosterV2 = false,
  reassignmentV1 = false
) {
  const ctx = await current(input);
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
  await atomic(() => [
    permissionGuard(ctx),
    noticeSessionGuard(ctx, sessionId),
    profileNoticeGuard(ctx, candidate),
  ]);
  return {
    type:
      candidate.kind === 'leave'
        ? candidate.sourceType === 'leave_reassignment' ||
          candidate.sourceType === 'leave_reassignment_owner'
          ? candidate.sourceType
          : candidate.sourceType === 'leave_revocation'
            ? 'leave_revocation'
            : candidate.sourceType === 'leave_evidence'
              ? 'leave_mine'
              : candidate.data.status === 'pending'
                ? 'leave_review'
                : 'leave_mine'
        : candidate.sourceType,
    id: candidate.sourceId,
  };
}
