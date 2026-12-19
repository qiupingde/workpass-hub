/** Notification reads never refresh/materialize the outbox. Mutations use immutable human-approved proposals. */
import { createHash } from 'node:crypto';
import { hrDictionary } from '@/server/hr/localized-text';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrMembership } from '@/config/db/hr-core-schema';
import {
  hrNotificationBinding as binding,
  hrNotificationDelivery as delivery,
  hrNotificationEndpoint as endpoint,
} from '@/config/db/hr-notification-schema';
import { NOTIFICATION_AGENT_ACTIONS } from '@/config/hr/notification-agent-actions';
import type { HrContext } from '@/config/hr/types';
import { getContext, getWorkspace } from '@/modules/hr/core';
import { decryptSecret, encryptSecret } from '@/lib/crypto';

import type { HrLocale } from './error-localization';
import {
  notificationConfig,
  testRecipientAllowed,
} from './notification-provider';
import {
  notificationCommand,
  NotificationError,
  notificationPermissionKey,
  notificationSource,
  notificationView,
} from './notifications';

const digest = (x: unknown) =>
  createHash('sha256').update(JSON.stringify(x)).digest('hex');
const channel = z.enum(['email', 'whatsapp']);
const dictionary = (locale: HrLocale) => hrDictionary(locale);
const t = (locale: HrLocale, key: string) =>
  dictionary(locale)['hr.assistant.' + key] || key;
const n = (locale: HrLocale, key: string) =>
  dictionary(locale)['hr.notifications.' + key] || key;
async function scope(input: HrContext) {
  const ctx = await getContext(input.userId, input.companyId);
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(eq(hrMembership.id, ctx.membershipId), eq(hrMembership.active, true))
    );
  if (!member) throw new NotificationError('forbidden', 403);
  return { ...ctx, notificationMembershipVersion: member.version };
}
export async function queryAgentNotifications(
  input: HrContext,
  raw: unknown,
  locale?: HrLocale
) {
  const ctx = await scope(input);
  const q = z
    .object({
      id: z.string().min(1).max(100).optional(),
      page: z.number().int().min(1).max(100000).default(1),
      filter: z.enum(['all', 'unread', 'important']).default('all'),
      kind: z.enum(['expiry', 'time', 'payroll', 'task']).optional(),
      search: z.string().max(180).default(''),
    })
    .strict()
    .parse(raw);
  const v = await notificationView(
    ctx,
    q.id ? { id: q.id, fresh: true } : { ...q, fresh: true }
  );
  return {
    total: v.total,
    unread: v.unread,
    page: v.page,
    pages: v.pages,
    items: v.items.map((x) => ({
      ...x,
      createdAt: x.createdAt || null,
      link: {
        type: x.sourceType,
        id: x.sourceId,
        label: [
          x.data.name,
          x.data.date,
          n(locale ?? v.preference.language, 'kind.' + x.kind),
        ]
          .filter(Boolean)
          .join(' · '),
      },
    })),
    link: { type: 'notifications', id: 'inbox', label: '' },
    readOnly: true,
  };
}
export async function queryAgentNotificationSettings(
  input: HrContext,
  raw: unknown,
  locale: HrLocale = 'en'
) {
  const ctx = await scope(input);
  const q = z.object({ channel: channel.optional() }).strict().parse(raw);
  const v = await notificationView(ctx);
  return {
    preferences: v.preference,
    preferenceVersion: v.preferenceVersion,
    setupProgress: v.preference.setup,
    endpoints: v.endpoints.filter((x) => !q.channel || x.channel === q.channel),
    bindings: v.bindings.filter((x) => !q.channel || x.channel === q.channel),
    channels: q.channel ? { [q.channel]: v.channels[q.channel] } : v.channels,
    mode: v.mode,
    canManageOwnPreferences: true,
    canManageOwnReceiver: true,
    canManageOwnBinding: true,
    canManageCompanyRules: v.canManage,
    ...(v.canManage ? { rules: v.rules } : {}),
    link: {
      type: 'notifications',
      id: 'channels',
      label: n(locale, 'title'),
    },
    readOnly: true,
  };
}
export async function queryAgentNotificationDeliveries(
  input: HrContext,
  raw: unknown,
  locale: HrLocale = 'en'
) {
  const ctx = await scope(input);
  const q = z
    .object({
      channel: channel.optional(),
      status: z
        .enum([
          'queued',
          'sending',
          'accepted',
          'sent',
          'delivered',
          'read',
          'failed',
          'unknown',
          'cancelled',
        ])
        .optional(),
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      page: z.number().int().min(1).max(100000).default(1),
    })
    .strict()
    .parse(raw);
  const where = and(
    eq(delivery.companyId, ctx.companyId),
    eq(delivery.userId, ctx.userId),
    eq(delivery.permissionKey, notificationPermissionKey(ctx)),
    q.channel ? eq(delivery.channel, q.channel) : undefined,
    q.status ? eq(delivery.status, q.status) : undefined,
    q.from
      ? sql`${delivery.createdAt} >= ${Date.parse(q.from + 'T00:00:00+08:00')}`
      : undefined,
    q.to
      ? sql`${delivery.createdAt} < ${Date.parse(q.to + 'T00:00:00+08:00') + 86400000}`
      : undefined
  );
  const [counts, items] = await Promise.all([
    db()
      .select({ total: sql<number>`count(*)` })
      .from(delivery)
      .where(where),
    db()
      .select({
        id: delivery.id,
        channel: delivery.channel,
        kind: delivery.kind,
        status: delivery.status,
        reason: delivery.reason,
        attempts: delivery.attempts,
        createdAt: delivery.createdAt,
        updatedAt: delivery.updatedAt,
      })
      .from(delivery)
      .where(where)
      .orderBy(desc(delivery.createdAt), asc(delivery.id))
      .limit(20)
      .offset((q.page - 1) * 20),
  ]);
  return {
    total: Number(counts[0].total),
    page: q.page,
    hasMore: q.page * 20 < Number(counts[0].total),
    items,
    link: { type: 'notifications', id: 'history', label: n(locale, 'history') },
    readOnly: true,
  };
}
async function state(input: HrContext) {
  const ctx = await scope(input);
  const v = await notificationView(ctx);
  const es = await db()
    .select({
      id: endpoint.id,
      version: endpoint.version,
      channel: endpoint.channel,
      status: endpoint.status,
      hash: endpoint.addressHash,
      consent: endpoint.consentAt,
    })
    .from(endpoint)
    .where(
      and(
        eq(endpoint.companyId, ctx.companyId),
        eq(endpoint.userId, ctx.userId)
      )
    )
    .orderBy(asc(endpoint.id));
  const bs = await db()
    .select({
      id: binding.id,
      version: binding.version,
      status: binding.status,
      expiresAt: binding.expiresAt,
    })
    .from(binding)
    .where(
      and(
        eq(binding.companyId, ctx.companyId),
        eq(binding.userId, ctx.userId),
        inArray(binding.status, ['pending', 'received'])
      )
    )
    .orderBy(asc(binding.id));
  return {
    ctx,
    v,
    es,
    stamp: digest([
      notificationPermissionKey(ctx),
      v.preferenceVersion,
      v.rules,
      es,
      bs,
    ]),
  };
}
async function preflight(
  ctx: HrContext,
  v: Awaited<ReturnType<typeof notificationView>>,
  action: string,
  data: Record<string, unknown>
) {
  if (action === 'notification.rule') {
    if (ctx.role !== 'admin') throw new NotificationError('forbidden', 403);
    for (const userId of (data.changes as { recipients?: string[] })
      .recipients || []) {
      const [m] = await db()
        .select()
        .from(hrMembership)
        .where(
          and(
            eq(hrMembership.companyId, ctx.companyId),
            eq(hrMembership.userId, userId),
            eq(hrMembership.active, true)
          )
        );
      if (!m) throw new NotificationError('forbidden', 403);
    }
  }
  if (action === 'notification.preferences') {
    const changes = data.changes as Record<string, unknown>;
    for (const c of ['email', 'whatsapp'] as const)
      if (
        (changes[c] === true ||
          (c === 'email' && changes.fallbackEmail === true)) &&
        !v.endpoints.some(
          (x) => x.channel === c && x.status === 'verified' && x.consentAt
        )
      )
        throw new NotificationError('verifyFirst');
  }
  if (action === 'notification.endpoint.save') {
    if (!process.env.CONFIG_ENCRYPTION_KEY)
      throw new NotificationError('securityNotReady', 503);
    const address = String(data.address).trim();
    if (data.channel === 'email') z.email().parse(address);
    else if (!/^\+?[1-9]\d{6,14}$/.test(address.replace(/[\s()-]/g, '')))
      throw new NotificationError('invalidAddress');
  }
  if (['notification.test', 'notification.binding.start'].includes(action)) {
    const c = channel.parse(data.channel);
    if (!notificationConfig().channels[c].ready)
      throw new NotificationError('notConfigured', 503);
    const [ep] = await db()
      .select()
      .from(endpoint)
      .where(
        and(
          eq(endpoint.companyId, ctx.companyId),
          eq(endpoint.userId, ctx.userId),
          eq(endpoint.channel, c)
        )
      );
    if (!ep?.consentAt || ep.status === 'paused')
      throw new NotificationError('consentRequired');
    if (action === 'notification.test' && ep.status !== 'verified')
      throw new NotificationError('verifyFirst');
    const address = await decryptSecret(ep.address);
    if (!address) throw new NotificationError('securityNotReady', 503);
    if (!testRecipientAllowed(c, address))
      throw new NotificationError('testRecipient');
  }
  if (action === 'notification.binding.confirm') {
    const b = v.bindings.find((x) => x.id === data.id);
    if (!b) throw new NotificationError('bindingExpired', 409);
    if (b.channel !== 'whatsapp')
      throw new NotificationError('emailWebsiteOnly');
    if (b.status !== 'received') throw new NotificationError('waitForMessage');
  }
  if (['notification.read', 'notification.acknowledge'].includes(action))
    await notificationSource(ctx, String(data.id));
}
export async function prepareNotificationAction(
  input: HrContext,
  action: string,
  raw: Record<string, unknown>,
  locale: HrLocale
) {
  const spec =
    NOTIFICATION_AGENT_ACTIONS[
      action as keyof typeof NOTIFICATION_AGENT_ACTIONS
    ];
  if (!spec) throw new NotificationError('invalidAction');
  const data = spec.schema.parse(raw) as Record<string, unknown>;
  const { ctx, v, stamp } = await state(input);
  await preflight(ctx, v, action, data);
  const fields: { label: string; name: string; value: string }[] = [];
  const field = (key: string, value: unknown) =>
    fields.push({
      name: key,
      label: t(locale, 'notification_field_' + key),
      value:
        typeof value === 'boolean'
          ? t(locale, value ? 'notificationYes' : 'notificationNo')
          : String(value),
    });
  if (data.channel) {
    field('channel', n(locale, String(data.channel)));
    const ep = v.endpoints.find((x) => x.channel === data.channel);
    if (ep) field('receiver', ep.masked);
  }
  if (data.address) {
    const address = String(data.address);
    field(
      'address',
      data.channel === 'email'
        ? address.replace(/^(.).*(@.*)$/, '$1•••$2')
        : '+' +
            address.replace(/\D/g, '').slice(0, 2) +
            ' •••• ' +
            address.slice(-4)
    );
    field('consent', true);
    data.address = await encryptSecret(address);
  }
  if (data.kind) field('kind', n(locale, 'kind.' + data.kind));
  if (data.changes) {
    for (const [key, value] of Object.entries(
      data.changes as Record<string, unknown>
    )) {
      if (key === 'recipients') {
        const workspace = await getWorkspace(ctx, {
          timeline: 'none',
          audit: false,
        });
        field(
          key,
          (value as string[])
            .map(
              (id) =>
                workspace.members.find((x) => x.userId === id)?.name ||
                workspace.members.find((x) => x.userId === id)?.email ||
                id
            )
            .join(' · ') || t(locale, 'notificationNobody')
        );
      } else field(key, value);
    }
  }
  if (data.id && action === 'notification.binding.confirm') {
    const b = v.bindings.find((x) => x.id === data.id)!;
    field('channel', n(locale, b.channel));
    field(
      'receiver',
      b.masked ||
        v.endpoints.find((x) => x.channel === b.channel)?.masked ||
        '—'
    );
  }
  if (
    data.id &&
    ['notification.read', 'notification.acknowledge'].includes(action)
  ) {
    const row = (
      await notificationView(ctx, { id: String(data.id), fresh: true })
    ).items[0];
    if (!row) throw new NotificationError('sourceUnavailable', 404);
    const facts = row.data;
    field(
      'reminder',
      [n(locale, 'kind.' + row.kind), facts.name, facts.date]
        .filter(Boolean)
        .join(' · ')
    );
  }
  if (action === 'notification.test')
    field('effect', t(locale, 'notificationTestEffect'));
  if (action === 'notification.binding.start')
    field(
      'effect',
      t(
        locale,
        data.channel === 'email'
          ? 'notificationEmailEffect'
          : 'notificationWhatsappEffect'
      )
    );
  if (action === 'notification.rule')
    field('effect', t(locale, 'notificationRuleEffect'));
  if (action === 'notification.preferences')
    field('effect', t(locale, 'notificationPreferenceEffect'));
  if (action === 'notification.preferences') {
    data.version = v.preferenceVersion;
    data.data = {
      ...v.preference,
      ...(data.changes as Record<string, unknown>),
    };
    delete data.changes;
  }
  if (action === 'notification.rule') {
    const r = v.rules.find((x) => x.kind === data.kind)!;
    data.version = r.version;
    data.data = { ...r.data, ...(data.changes as Record<string, unknown>) };
    delete data.changes;
  }
  data.__notificationGuard = stamp;
  return { data, fields };
}
export async function executeNotificationAction(
  input: HrContext,
  action: string,
  stored: Record<string, unknown>
) {
  const data = { ...stored };
  const { ctx, v, es, stamp } = await state(input);
  if (data.__notificationGuard !== stamp)
    throw new NotificationError('stale', 409);
  delete data.__notificationGuard;
  if (action === 'notification.endpoint.save') {
    const address = await decryptSecret(String(data.address));
    if (!address) throw new NotificationError('securityNotReady', 503);
    data.address = address;
  }
  const check = {
    ...data,
    ...(action === 'notification.preferences'
      ? { changes: data.data }
      : action === 'notification.rule'
        ? { changes: data.data }
        : {}),
  };
  await preflight(ctx, v, action, check);
  const expectedGuard = and(
    sql`(select version from hr_membership where id=${ctx.membershipId}) = ${ctx.notificationMembershipVersion}`,
    sql`(select count(*) from hr_notification_endpoint where company_id=${ctx.companyId} and user_id=${ctx.userId}) = ${es.length}`,
    ...es.map(
      (ep: { id: string; version: number }) =>
        sql`exists(select 1 from hr_notification_endpoint where id=${ep.id} and version=${ep.version})`
    )
  )!;
  const approvedContext = { ...ctx, notificationExpectedGuard: expectedGuard };
  const result = await notificationCommand(
    approvedContext,
    action.slice('notification.'.length),
    data
  );
  const output: Record<string, unknown> = {
    id: (result as { id?: string }).id,
    reference: {
      type: 'notifications',
      id: ['notification.test'].includes(action)
        ? 'history'
        : ['notification.read', 'notification.acknowledge'].includes(action)
          ? 'inbox'
          : [
                'notification.binding.start',
                'notification.endpoint.save',
              ].includes(action)
            ? 'binding:' + String(data.channel)
            : 'channels',
      label: 'Notification centre',
    },
  };
  if (action === 'notification.binding.start' && data.channel === 'whatsapp') {
    const b = result as {
      id: string;
      url: string;
      message: string;
      expiresAt: number;
    };
    output.bindingEncrypted = await encryptSecret(
      JSON.stringify({
        id: b.id,
        url: b.url,
        message: b.message,
        expiresAt: b.expiresAt,
      })
    );
  }
  return output;
}
