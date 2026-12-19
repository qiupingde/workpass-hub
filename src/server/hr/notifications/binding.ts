import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import {
  hrNotificationBinding as binding,
  hrNotificationDelivery as delivery,
  hrNotificationEndpoint as endpoint,
} from '@/config/db/hr-notification-schema';
import type { HrContext } from '@/config/hr/types';
import { auditLogValues, getContext } from '@/modules/hr/core';
import { decryptSecret } from '@/lib/crypto';

import {
  notificationConfig,
  sendNotificationMessage,
  testRecipientAllowed,
} from '../notification-provider';
import {
  current,
  endpoints,
  hash,
  NotificationError,
  owned,
  owner,
  permissionGuard,
  permissionKey,
} from './shared';

export async function startBinding(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  const { channel } = z
    .object({ channel: z.enum(['email', 'whatsapp']) })
    .strict()
    .parse(raw);
  const config = notificationConfig();
  if (!config.channels[channel].ready)
    throw new NotificationError('notConfigured', 503);
  const ep = (await endpoints(ctx)).find(
    (x: typeof endpoint.$inferSelect) =>
      x.channel === channel && x.consentAt && x.status !== 'paused'
  );
  if (!ep) throw new NotificationError('consentRequired');
  const address = await decryptSecret(ep.address);
  if (!address) throw new NotificationError('securityNotReady', 503);
  if (!testRecipientAllowed(channel, address))
    throw new NotificationError('testRecipient');
  const token = randomBytes(24).toString('hex'),
    now = Date.now(),
    id = randomUUID();
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: endpoint,
      column: 'status',
      where: eq(endpoint.id, ep.id),
      require: and(
        eq(endpoint.version, ep.version),
        sql`${endpoint.consentAt} is not null`
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    q
      .update(binding)
      .set({ status: 'cancelled', updatedAt: now })
      .where(
        and(
          owner(binding, ctx),
          eq(binding.channel, channel),
          inArray(binding.status, ['pending', 'received'])
        )
      ),
    q.insert(binding).values({
      id,
      companyId: ctx.companyId,
      userId: ctx.userId,
      endpointId: ep.id,
      channel,
      tokenHash: hash(token),
      permissionKey: permissionKey(ctx),
      expiresAt: now + 5 * 60_000,
      createdAt: now,
      updatedAt: now,
    }),
    q
      .update(endpoint)
      .set({
        status: ep.status === 'verified' ? 'verified' : 'pending',
        version: sql`${endpoint.version}+1`,
        updatedAt: now,
      })
      .where(and(eq(endpoint.id, ep.id), eq(endpoint.version, ep.version))),
  ]);
  if (channel === 'whatsapp')
    return {
      id,
      expiresAt: now + 5 * 60_000,
      url:
        'https://wa.me/' +
        process.env.WHATSAPP_BUSINESS_NUMBER!.replace(/^\+/, '') +
        '?text=' +
        encodeURIComponent('BIND ' + token),
      message: 'BIND ' + token,
    };
  const url = new URL(config.publicUrl);
  url.pathname = '/hr';
  url.search = new URLSearchParams({
    companyId: ctx.companyId,
    notificationBinding: id,
    notificationToken: token,
  }).toString();
  const result = await sendNotificationMessage(
    'email',
    address,
    `Confirm notification email: ${url.toString()}\nThis link expires in 5 minutes. Sign in and confirm in WorkPass Hub.`,
    {
      subject: 'WorkPass Hub · Verify notification email',
      link: '',
      language: 'en',
      kind: 'verification',
    }
  );
  if (!['accepted', 'delivered'].includes(result.status))
    throw new NotificationError(
      result.status === 'unknown'
        ? 'uncertain'
        : result.reason || 'providerRejected',
      503
    );
  return { id, expiresAt: now + 5 * 60_000, status: result.status };
}

export async function confirmBinding(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  const { id, token } = z
    .object({
      id: z.string().min(1).max(100),
      token: z.string().max(100).optional(),
    })
    .strict()
    .parse(raw);
  const [b] = await owned(binding, ctx, id);
  if (
    !b ||
    b.permissionKey !== permissionKey(ctx) ||
    b.expiresAt < Date.now() ||
    !['pending', 'received'].includes(b.status)
  )
    throw new NotificationError('bindingExpired', 409);
  if (b.channel === 'email' && (!token || hash(token) !== b.tokenHash))
    throw new NotificationError('bindingInvalid');
  if (b.channel === 'whatsapp' && b.status !== 'received')
    throw new NotificationError('waitForMessage');
  const [ep] = await owned(endpoint, ctx, b.endpointId);
  if (!ep?.consentAt || ep.status === 'paused')
    throw new NotificationError('consentRequired');
  const now = Date.now();
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: binding,
      column: 'status',
      where: eq(binding.id, b.id),
      require: and(
        eq(binding.version, b.version),
        inArray(binding.status, ['pending', 'received']),
        sql`${binding.expiresAt} >= ${now}`
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    guard({
      table: endpoint,
      column: 'status',
      where: eq(endpoint.id, ep.id),
      require: and(
        eq(endpoint.version, ep.version),
        sql`${endpoint.consentAt} is not null`
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    b.channel === 'whatsapp' &&
      guard({
        table: endpoint,
        column: 'status',
        where: eq(endpoint.id, ep.id),
        require: sql`not exists (select 1 from hr_notification_endpoint other where other.channel = 'whatsapp' and other.status = 'verified' and other.address_hash = ${ep.addressHash} and other.user_id <> ${ctx.userId})`,
        message: 'WhatsApp number already bound',
      }),
    q
      .update(binding)
      .set({ status: 'confirmed', version: b.version + 1, updatedAt: now })
      .where(eq(binding.id, b.id)),
    q
      .update(endpoint)
      .set({
        status: 'verified',
        verifiedAt: now,
        version: ep.version + 1,
        updatedAt: now,
      })
      .where(eq(endpoint.id, ep.id)),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'notification',
        entityId: ep.id,
        action: 'notification.verified',
        sensitivity: 'person',
        after: { channel: b.channel, masked: ep.masked },
        reason: 'Recipient ownership confirmed in signed-in account',
      })
    ),
  ]);
  return { verified: true };
}

export async function receiveWhatsappBinding(sender: string, text: string) {
  const address = sender.replace(/^\+/, '');
  if (/^(STOP|停止|退订)$/i.test(text.trim())) {
    const rows = await db()
      .select()
      .from(endpoint)
      .where(
        and(
          eq(endpoint.channel, 'whatsapp'),
          eq(endpoint.addressHash, hash(address))
        )
      );
    for (const ep of rows) {
      if (ep.status === 'paused' && !ep.consentAt) continue;
      const at = Date.now();
      await atomic((q) => [
        q.insert(hrAuditLog).values(
          auditLogValues(
            { companyId: ep.companyId, userId: ep.userId } as HrContext,
            {
              entityType: 'notification',
              entityId: ep.id,
              action: 'notification.opt_out',
              sensitivity: 'person',
              after: { channel: 'whatsapp', masked: ep.masked },
              reason: 'Recipient sent STOP to verified provider webhook',
            }
          )
        ),
        q
          .update(endpoint)
          .set({
            status: 'paused',
            consentAt: null,
            version: sql`${endpoint.version}+1`,
            updatedAt: at,
          })
          .where(eq(endpoint.id, ep.id)),
        q
          .update(binding)
          .set({ status: 'cancelled', updatedAt: at })
          .where(
            and(
              eq(binding.endpointId, ep.id),
              inArray(binding.status, ['pending', 'received'])
            )
          ),
        q
          .update(delivery)
          .set({ status: 'cancelled', reason: 'paused', updatedAt: at })
          .where(
            and(eq(delivery.endpointId, ep.id), eq(delivery.status, 'queued'))
          ),
      ]);
    }
    return;
  }

  const token = text.trim().match(/^BIND ([a-f0-9]{48})$/)?.[1];
  if (!token) return;
  const [b] = await db()
    .select()
    .from(binding)
    .where(eq(binding.tokenHash, hash(token)));
  if (
    !b ||
    b.channel !== 'whatsapp' ||
    b.status !== 'pending' ||
    b.expiresAt < Date.now()
  )
    return;
  let ctx;
  try {
    ctx = await current(await getContext(b.userId, b.companyId));
  } catch {
    return;
  }
  if (b.permissionKey !== permissionKey(ctx)) return;
  const [ep] = await owned(endpoint, ctx, b.endpointId);
  if (
    !ep?.consentAt ||
    ep.addressHash !== hash(address) ||
    ep.status === 'paused'
  )
    return;
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: binding,
      column: 'status',
      where: eq(binding.id, b.id),
      require: and(
        eq(binding.status, 'pending'),
        eq(binding.version, b.version),
        sql`${binding.expiresAt}>=${Date.now()}`
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    guard({
      table: endpoint,
      column: 'status',
      where: eq(endpoint.id, ep.id),
      require: and(
        eq(endpoint.version, ep.version),
        sql`${endpoint.consentAt} is not null`
      )!,
      message: 'Record changed. Refresh and try again.',
    }),
    q
      .update(binding)
      .set({
        status: 'received',
        masked: ep.masked,
        version: b.version + 1,
        updatedAt: Date.now(),
      })
      .where(eq(binding.id, b.id)),
  ]);
}
