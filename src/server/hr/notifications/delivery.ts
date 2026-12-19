import { randomUUID } from 'node:crypto';
import { and, asc, eq, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrCompany, hrMembership } from '@/config/db/hr-core-schema';
import {
  hrNotificationDelivery as delivery,
  hrNotificationEndpoint as endpoint,
  hrNotification as notice,
} from '@/config/db/hr-notification-schema';
import {
  NOTIFICATION_KINDS,
  type NotificationChannel,
} from '@/config/hr/notification-types';
import type { HrContext } from '@/config/hr/types';
import { getContext, singaporeToday } from '@/modules/hr/core';
import { decryptSecret } from '@/lib/crypto';

import {
  notificationConfig,
  sendNotificationMessage,
  testRecipientAllowed,
} from '../notification-provider';
import { eventKey, notificationCandidates } from './candidates';
import {
  current,
  endpoints,
  hash,
  owner,
  permissionGuard,
  permissionKey,
  preferences,
  rules,
} from './shared';

export async function fallbackEmail(
  ctx: HrContext,
  row: typeof delivery.$inferSelect,
  ids: string[]
) {
  const p = (await preferences(ctx)).data;
  if (
    !p.fallbackEmail ||
    row.kind === 'test' ||
    row.permissionKey !== permissionKey(ctx)
  )
    return;
  const mail = (await endpoints(ctx)).find(
    (x: typeof endpoint.$inferSelect) =>
      x.channel === 'email' && x.status === 'verified' && x.consentAt
  );
  if (!mail) return;
  await atomic((q) => [
    permissionGuard(ctx),
    q
      .insert(delivery)
      .values({
        id: randomUUID(),
        companyId: ctx.companyId,
        userId: ctx.userId,
        eventKey: hash('fallback:' + row.id),
        endpointId: mail.id,
        permissionKey: permissionKey(ctx),
        channel: 'email',
        kind: row.kind,
        dataJson: JSON.stringify({ ids, fallbackFor: row.id }),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        nextAttemptAt: Date.now(),
      })
      .onConflictDoNothing(),
  ]);
}

export async function whatsappDeliveryReceipt(id: string, status: string) {
  const allowed: Record<string, number> = {
    accepted: 0,
    sent: 1,
    delivered: 2,
    read: 3,
    failed: 4,
  };
  if (!(status in allowed)) return;
  const [row] = await db()
    .select()
    .from(delivery)
    .where(and(eq(delivery.channel, 'whatsapp'), eq(delivery.providerId, id)));
  if (!row) return;
  if (
    ['cancelled', 'failed', 'unknown'].includes(row.status) ||
    allowed[row.status] >= allowed[status] ||
    (status === 'failed' && ['delivered', 'read'].includes(row.status))
  )
    return;
  await db()
    .update(delivery)
    .set({ status, updatedAt: Date.now() })
    .where(and(eq(delivery.id, row.id), eq(delivery.status, row.status)));
  if (status === 'failed') {
    try {
      const ctx = await current(await getContext(row.userId, row.companyId));
      await fallbackEmail(ctx, row, JSON.parse(row.dataJson).ids);
    } catch {
      /* Revoked users do not receive fallback. */
    }
  }
}

export async function queueNotifications(ctx: HrContext) {
  const p = (await preferences(ctx)).data;
  const [es, rs, ns] = await Promise.all([
    endpoints(ctx),
    rules(ctx),
    db()
      .select()
      .from(notice)
      .where(
        and(
          owner(notice, ctx),
          eq(notice.active, true),
          eq(notice.permissionKey, permissionKey(ctx))
        )
      ),
  ]);
  const now = Date.now(),
    day = singaporeToday(),
    hour = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Singapore',
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(new Date())
    );
  for (const kind of NOTIFICATION_KINDS) {
    const r = rs.find((x) => x.kind === kind)!.data;
    if (!r.enabled || !r.recipients.includes(ctx.userId)) continue;
    for (const channel of ['email', 'whatsapp'] as const) {
      const ep = es.find(
        (x: typeof endpoint.$inferSelect) =>
          x.channel === channel && x.status === 'verified' && x.consentAt
      );
      if (!p[channel] || !ep) continue;
      const relevant = ns.filter(
        (x: typeof notice.$inferSelect) =>
          x.kind === kind &&
          (x.severity === 'important'
            ? p.important
            : p.digest && hour >= r.digestHour)
      );
      if (!relevant.length) continue;
      const key = hash(
        [ctx.companyId, ctx.userId, channel, kind, day].join(':')
      );
      const dataJson = JSON.stringify({
        ids: relevant.map((x: typeof notice.$inferSelect) => x.id).sort(),
      });
      await atomic((q) => [
        permissionGuard(ctx),
        q
          .insert(delivery)
          .values({
            id: randomUUID(),
            companyId: ctx.companyId,
            userId: ctx.userId,
            endpointId: ep.id,
            permissionKey: permissionKey(ctx),
            channel,
            kind,
            eventKey: key,
            dataJson,
            createdAt: now,
            updatedAt: now,
            nextAttemptAt: now,
          })
          .onConflictDoUpdate({
            target: delivery.eventKey,
            set: {
              endpointId: ep.id,
              permissionKey: permissionKey(ctx),
              dataJson,
              status: 'queued',
              reason: sql`case when ${delivery.status} = 'cancelled' then '' else ${delivery.reason} end`,
              nextAttemptAt: sql`case when ${delivery.status} = 'cancelled' then ${now} else ${delivery.nextAttemptAt} end`,
              leaseUntil: null,
              version: sql`${delivery.version} + 1`,
              updatedAt: now,
            },
            setWhere: or(
              and(
                eq(delivery.status, 'cancelled'),
                eq(delivery.reason, 'resolved')
              ),
              and(
                eq(delivery.status, 'queued'),
                eq(delivery.permissionKey, permissionKey(ctx)),
                eq(delivery.endpointId, ep.id),
                sql`${delivery.dataJson} <> ${dataJson}`
              )
            ),
          }),
      ]);
    }
  }
}

export async function dispatchNotifications(
  input: HrContext,
  options: { id?: string } = {}
) {
  const ctx = await current(input);
  const config = notificationConfig();
  if (config.mode === 'disabled') return { processed: 0, mode: config.mode };
  const rows = await db()
    .select()
    .from(delivery)
    .where(
      and(
        owner(delivery, ctx),
        eq(delivery.status, 'queued'),
        options.id ? eq(delivery.id, options.id) : undefined,
        sql`${delivery.nextAttemptAt} <= ${Date.now()}`
      )
    )
    .orderBy(asc(delivery.createdAt))
    .limit(20);
  let processed = 0;
  for (const row of rows) {
    const ep = (await endpoints(ctx)).find(
      (x: typeof endpoint.$inferSelect) => x.id === row.endpointId
    );
    const p = (await preferences(ctx)).data;
    if (
      row.permissionKey !== permissionKey(ctx) ||
      !ep ||
      ep.status !== 'verified' ||
      !ep.consentAt ||
      (row.kind !== 'test' &&
        !p[row.channel as NotificationChannel] &&
        !(
          row.channel === 'email' &&
          JSON.parse(row.dataJson).fallbackFor &&
          p.fallbackEmail
        ))
    ) {
      await db()
        .update(delivery)
        .set({
          status: 'cancelled',
          reason: 'scopeChanged',
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(delivery.id, row.id),
            eq(delivery.status, 'queued'),
            eq(delivery.version, row.version)
          )
        );
      continue;
    }
    const channel = row.channel as NotificationChannel;
    if (!config.channels[channel].ready) continue;
    if (row.kind !== 'test') {
      const r = (await rules(ctx)).find((x) => x.kind === row.kind);
      if (!r?.data.enabled || !r.data.recipients.includes(ctx.userId)) {
        await db()
          .update(delivery)
          .set({
            status: 'cancelled',
            reason: 'scopeChanged',
            updatedAt: Date.now(),
          })
          .where(
            and(
              eq(delivery.id, row.id),
              eq(delivery.status, 'queued'),
              eq(delivery.version, row.version)
            )
          );
        continue;
      }
    }
    const address = await decryptSecret(ep.address);
    if (!address || !testRecipientAllowed(channel, address)) continue;
    let ids: string[] = JSON.parse(row.dataJson).ids;
    const currentCandidates = await notificationCandidates(ctx);
    const importantIds = new Set(
      currentCandidates
        .filter((x) => x.severity === 'important')
        .map((x) => hash(ctx.companyId + ctx.userId + eventKey(x)))
    );
    if (row.kind !== 'test') {
      const candidates = new Set(
        currentCandidates
          .filter((x) => (x.severity === 'important' ? p.important : p.digest))
          .map((x) => hash(ctx.companyId + ctx.userId + eventKey(x)))
      );
      ids = ids.filter((id) => candidates.has(id));
      if (!ids.length) {
        await db()
          .update(delivery)
          .set({
            status: 'cancelled',
            reason: 'resolved',
            updatedAt: Date.now(),
          })
          .where(
            and(
              eq(delivery.id, row.id),
              eq(delivery.status, 'queued'),
              eq(delivery.version, row.version)
            )
          );
        continue;
      }
      const hhmm = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Singapore',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date());
      const quiet =
        p.quietStart === p.quietEnd
          ? false
          : p.quietStart > p.quietEnd
            ? hhmm >= p.quietStart || hhmm < p.quietEnd
            : hhmm >= p.quietStart && hhmm < p.quietEnd;
      if (quiet) continue;
    }
    try {
      await atomic((q) => [
        permissionGuard(ctx),
        guard({
          table: delivery,
          column: 'status',
          where: eq(delivery.id, row.id),
          require: and(
            eq(delivery.status, 'queued'),
            eq(delivery.version, row.version)
          )!,
          message: 'Record changed. Refresh and try again.',
        }),
        guard({
          table: endpoint,
          column: 'status',
          where: eq(endpoint.id, ep.id),
          require: and(
            eq(endpoint.status, 'verified'),
            eq(endpoint.version, ep.version),
            sql`${endpoint.consentAt} is not null`
          )!,
          message: 'Record changed. Refresh and try again.',
        }),
        q
          .update(delivery)
          .set({
            status: 'sending',
            leaseUntil: Date.now() + 60_000,
            attempts: row.attempts + 1,
            version: row.version + 1,
            updatedAt: Date.now(),
          })
          .where(eq(delivery.id, row.id)),
      ]);
    } catch {
      continue;
    }
    const [company] = await db()
      .select()
      .from(hrMembership)
      .where(eq(hrMembership.id, ctx.membershipId));
    if (
      !company?.active ||
      company.role !== ctx.role ||
      company.version !==
        (ctx as HrContext & { notificationMembershipVersion?: number })
          .notificationMembershipVersion
    ) {
      await db()
        .update(delivery)
        .set({
          status: 'cancelled',
          reason: 'scopeChanged',
          updatedAt: Date.now(),
        })
        .where(eq(delivery.id, row.id));
      continue;
    }
    const link = new URL(config.publicUrl);
    link.pathname = '/hr';
    link.search = new URLSearchParams({
      companyId: ctx.companyId,
      notifications: '1',
    }).toString();
    const [employer] = await db()
      .select({ name: hrCompany.name })
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId));
    const text =
      p.language === 'zh'
        ? `WorkPass Hub · ${employer?.name || ''}：${row.kind === 'test' ? '这是一条通知渠道测试提醒。' : `你有 ${ids.length} 项待处理事项。`}请登录查看。`
        : `WorkPass Hub · ${employer?.name || ''}: ${row.kind === 'test' ? 'This is a notification channel test.' : `${ids.length} items need your attention.`} Sign in to view.`;
    const outcome = await sendNotificationMessage(
      channel,
      address,
      text + '\n' + link.toString(),
      {
        subject:
          'WorkPass Hub · ' +
          (p.language === 'zh' ? '待处理提醒' : 'Action required'),
        link: link.search.slice(1),
        language: p.language,
        kind:
          row.kind === 'test'
            ? 'test'
            : ids.some((id) => importantIds.has(id))
              ? 'important'
              : 'digest',
      }
    );
    const retry = outcome.reason === 'rateLimited' && row.attempts < 2;
    if (
      channel === 'whatsapp' &&
      outcome.status === 'failed' &&
      !retry &&
      p.fallbackEmail &&
      row.kind !== 'test'
    ) {
      await fallbackEmail(ctx, row, ids);
    }
    await db()
      .update(delivery)
      .set({
        status: retry ? 'queued' : outcome.status,
        reason: outcome.reason || '',
        providerId: outcome.providerId || null,
        nextAttemptAt: Date.now() + 60_000 * (row.attempts + 1),
        leaseUntil: null,
        updatedAt: Date.now(),
      })
      .where(and(eq(delivery.id, row.id), eq(delivery.status, 'sending')));
    processed++;
  }
  return { processed, mode: config.mode };
}
