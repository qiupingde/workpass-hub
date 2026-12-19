import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrNotification } from '@/config/db/hr-notification-schema';
import type { HrContext } from '@/config/hr/types';
import {
  getLeaveEvidenceInboxCandidates,
  getLeaveInboxCandidates,
} from '@/modules/hr/leave';
import { revocationInboxCandidates } from '@/modules/hr/leave-entitlements/revocations';
import { isolatedLeaveReassignmentEnabled } from '@/modules/hr/leave-management/reassignment-gate';
import { candidateReassignmentInbox } from '@/modules/hr/leave-management/reassignment-inbox-candidate';

import { noticeSessionGuard } from './notice-session';
import {
  eventKey,
  notificationCandidates,
  type Candidate,
} from './notifications/candidates';
import {
  current,
  hash,
  NotificationError,
  owner,
  permissionGuard,
  permissionKey,
} from './notifications/shared';
import { profileInboxCandidates, profileNoticeGuard } from './profile-inbox';
import { candidateOwnerReassignmentNotices } from './reassignment-owner-notices-candidate';

const query = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  filter: z.enum(['all', 'unread', 'important']).default('all'),
});

export type MobileCandidate = Omit<Candidate, 'kind'> & {
  kind: Candidate['kind'] | 'leave' | 'profile';
  occurredAt?: number;
  sourceVersion?: number;
};

export function mobileEventKey(item: MobileCandidate) {
  if (item.kind !== 'leave' && item.kind !== 'profile')
    return eventKey(item as Candidate);
  // Leave stays in the mobile projection, never in external-delivery candidates.
  return hash(
    JSON.stringify([
      item.kind,
      item.sourceType,
      item.sourceId,
      item.data.date,
      item.data.status,
      item.severity,
      item.sourceVersion,
    ])
  );
}

export async function mobileNotificationCandidates(
  ctx: HrContext,
  rosterV2 = false,
  profileMode?: 'employee' | 'reviewer',
  reassignmentV1 = false
): Promise<{
  items: MobileCandidate[];
  reviewerTruncated: boolean;
  ownerTruncated: boolean;
}> {
  const [
    existing,
    leave,
    evidence,
    revocations,
    profile,
    reassigned,
    ownerReassigned,
  ] = await Promise.all([
    notificationCandidates(ctx),
    getLeaveInboxCandidates(ctx, rosterV2),
    getLeaveEvidenceInboxCandidates(ctx, rosterV2),
    revocationInboxCandidates(ctx, rosterV2),
    profileMode ? profileInboxCandidates(ctx, profileMode) : [],
    reassignmentV1 && isolatedLeaveReassignmentEnabled()
      ? reassignedCandidates(ctx)
      : { items: [], truncated: false },
    reassignmentV1 && isolatedLeaveReassignmentEnabled()
      ? candidateOwnerReassignmentNotices(ctx)
      : { items: [], truncated: false },
  ]);
  return {
    reviewerTruncated: reassigned.truncated,
    ownerTruncated: ownerReassigned.truncated,
    items: [
      ...existing,
      ...profile,
      ...reassigned.items,
      ...ownerReassigned.items.map((item) => ({
        kind: 'leave' as const,
        sourceType: 'leave_reassignment_owner',
        sourceId: item.id,
        personId: item.personId,
        severity: 'normal' as const,
        occurredAt: item.latestTime,
        sourceVersion: item.latestVersion,
        data: { name: item.name, date: item.startOn, status: 'pending' },
      })),
      ...revocations.map((item) => ({
        kind: 'leave' as const,
        sourceType: 'leave_revocation',
        sourceId: item.sourceId,
        personId: item.personId,
        severity:
          item.status === 'rejected'
            ? ('important' as const)
            : ('normal' as const),
        occurredAt: item.updatedAt,
        sourceVersion: item.version,
        data: {
          name: item.name,
          date: item.startOn,
          status: item.status,
          ...(item.calculationMode
            ? { calculationMode: item.calculationMode }
            : {}),
        },
      })),
      ...evidence.map((item) => ({
        kind: 'leave' as const,
        sourceType: 'leave_evidence',
        sourceId: item.sourceId,
        personId: item.personId,
        severity: item.isDue ? ('important' as const) : ('normal' as const),
        occurredAt: item.updatedAt,
        sourceVersion: item.version,
        data: {
          name: item.name,
          date: item.dueOn,
          status: 'evidence_required',
          ...(item.calculationMode
            ? { calculationMode: item.calculationMode }
            : {}),
        },
      })),
      ...leave
        .filter(
          (item) =>
            !reassigned.items.some(
              (candidate) => candidate.sourceId === item.sourceId
            )
        )
        .map((item) => ({
          kind: 'leave' as const,
          sourceType: 'leave',
          sourceId: item.sourceId,
          personId: item.personId,
          severity:
            item.status === 'rejected'
              ? ('important' as const)
              : ('normal' as const),
          occurredAt: item.updatedAt,
          sourceVersion: item.version,
          data: {
            name: item.name,
            date: item.startOn,
            status: item.status,
            ...(item.calculationMode
              ? { calculationMode: item.calculationMode }
              : {}),
          },
        })),
    ],
  };
}

/** Test-only in-app projection: never expose the private reason in a notification. */
async function reassignedCandidates(
  ctx: HrContext
): Promise<{ items: MobileCandidate[]; truncated: boolean }> {
  const result: MobileCandidate[] = [];
  let cursor: string | undefined;
  // Same bounded 200-item convention as ordinary leave inbox candidates.
  for (let page = 0; page < 4; page++) {
    const batch = await candidateReassignmentInbox(
      ctx,
      cursor ? { cursor } : {}
    );
    result.push(
      ...batch.items.map((item) => ({
        kind: 'leave' as const,
        sourceType: 'leave_reassignment',
        sourceId: item.id,
        personId: item.personId,
        severity: 'normal' as const,
        occurredAt: item.updatedAt,
        sourceVersion: item.version,
        data: { name: item.personName, date: item.startOn, status: 'pending' },
      }))
    );
    if (!batch.nextCursor) return { items: result, truncated: false };
    cursor = batch.nextCursor;
  }
  return { items: result, truncated: true };
}

/** Read-only authorized projection. No channel configuration or delivery work. */
export async function mobileInbox(
  input: HrContext,
  raw: unknown = {},
  rosterV2 = false,
  profileV1 = false,
  sessionId?: string,
  reassignmentV1 = false
) {
  const options = query.parse(raw);
  const ctx = await current(input);
  const accessKey = permissionKey(ctx);
  const [available, stored] = await Promise.all([
    mobileNotificationCandidates(
      ctx,
      rosterV2,
      profileV1 ? 'employee' : undefined,
      reassignmentV1
    ),
    db()
      .select({
        eventKey: hrNotification.eventKey,
        permissionKey: hrNotification.permissionKey,
        readAt: hrNotification.readAt,
        acknowledgedAt: hrNotification.acknowledgedAt,
        createdAt: hrNotification.createdAt,
        version: hrNotification.version,
      })
      .from(hrNotification)
      .where(owner(hrNotification, ctx)),
  ]);
  type ReadState = Pick<
    typeof hrNotification.$inferSelect,
    | 'eventKey'
    | 'permissionKey'
    | 'readAt'
    | 'acknowledgedAt'
    | 'createdAt'
    | 'version'
  >;
  const saved = new Map<string, ReadState>(
    stored.map((row: ReadState) => [row.eventKey, row])
  );
  const visible = available.items.map((item) => {
    const event = mobileEventKey(item);
    const previous = saved.get(event);
    const sameAccess = previous?.permissionKey === accessKey;
    return {
      id: hash(ctx.companyId + ctx.userId + event),
      kind: item.kind,
      severity: item.severity,
      sourceType: item.sourceType,
      sourceId: item.sourceId,
      createdAt: previous?.createdAt || item.occurredAt || 0,
      readAt: sameAccess ? previous.readAt : null,
      acknowledgedAt: sameAccess ? previous.acknowledgedAt : null,
      version: sameAccess ? previous.version : 1,
      data: {
        name: item.data.name,
        date: item.data.date,
        status: item.data.status,
        ...(item.data.calculationMode
          ? { calculationMode: item.data.calculationMode }
          : {}),
        ...(item.kind === 'payroll' && item.sourceType === 'payroll_window'
          ? { period: item.data.period }
          : {}),
      },
    };
  });
  const filtered = visible
    .filter(
      (item) =>
        (options.filter !== 'unread' || !item.readAt) &&
        (options.filter !== 'important' || item.severity === 'important')
    )
    .sort(
      (a, b) =>
        Number(b.severity === 'important') -
          Number(a.severity === 'important') ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id)
    );
  await atomic(() => [
    permissionGuard(ctx),
    noticeSessionGuard(ctx, sessionId),
  ]);
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const page = Math.min(options.page, pages);
  return {
    items: filtered.slice((page - 1) * 20, page * 20),
    total: filtered.length,
    unread: visible.filter((item) => !item.readAt).length,
    page,
    pageSize: 20,
    pages,
    ...(reassignmentV1 && isolatedLeaveReassignmentEnabled()
      ? {
          reassignmentReviewerTruncated: available.reviewerTruncated,
          reassignmentOwnerTruncated: available.ownerTruncated,
        }
      : {}),
  };
}

/** Mark the caller's currently authorized notice only; never approve its source. */
export async function markMobileNoticeRead(
  input: HrContext,
  raw: unknown,
  rosterV2 = false,
  profileV1 = false,
  sessionId?: string,
  reassignmentV1 = false
) {
  const { id } = z
    .object({ id: z.string().min(1).max(100) })
    .strict()
    .parse(raw);
  const ctx = await current(input);
  const candidate = (
    await mobileNotificationCandidates(
      ctx,
      rosterV2,
      profileV1 ? 'employee' : undefined,
      reassignmentV1
    )
  ).items.find(
    (item) => hash(ctx.companyId + ctx.userId + mobileEventKey(item)) === id
  );
  if (!candidate) throw new NotificationError('sourceUnavailable', 404);
  const accessKey = permissionKey(ctx);
  const now = Date.now();
  await atomic((q) => [
    permissionGuard(ctx),
    noticeSessionGuard(ctx, sessionId),
    profileNoticeGuard(ctx, candidate),
    q
      .insert(hrNotification)
      .values({
        id,
        companyId: ctx.companyId,
        userId: ctx.userId,
        eventKey: mobileEventKey(candidate),
        permissionKey: accessKey,
        kind: candidate.kind,
        severity: candidate.severity,
        personId: candidate.personId,
        sourceType: candidate.sourceType,
        sourceId: candidate.sourceId,
        dataJson: JSON.stringify(candidate.data),
        readAt: now,
        createdAt: candidate.occurredAt || now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          hrNotification.companyId,
          hrNotification.userId,
          hrNotification.eventKey,
        ],
        set: {
          active: true,
          permissionKey: accessKey,
          dataJson: JSON.stringify(candidate.data),
          readAt: sql`case when ${hrNotification.permissionKey} = ${accessKey} then coalesce(${hrNotification.readAt}, ${now}) else ${now} end`,
          acknowledgedAt: sql`case when ${hrNotification.permissionKey} = ${accessKey} then ${hrNotification.acknowledgedAt} else null end`,
          updatedAt: now,
        },
      }),
  ]);
  const [row] = await db()
    .select({ readAt: hrNotification.readAt })
    .from(hrNotification)
    .where(
      and(
        eq(hrNotification.id, id),
        eq(hrNotification.companyId, ctx.companyId),
        eq(hrNotification.userId, ctx.userId)
      )
    );
  return { id, readAt: row?.readAt ?? null };
}
