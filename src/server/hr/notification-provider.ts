import { createHmac, timingSafeEqual } from 'node:crypto';

import { CloudflareEmailProvider } from '@/core/email/cloudflare';
import type { NotificationChannel } from '@/config/hr/notification-types';

export function notificationConfig() {
  const e = process.env;
  const mode: 'disabled' | 'test' | 'live' =
    e.NOTIFY_SEND_MODE === 'live'
      ? 'live'
      : e.NOTIFY_SEND_MODE === 'test'
        ? 'test'
        : 'disabled';
  const publicUrl = e.NOTIFY_PUBLIC_BASE_URL || 'https://app.example.invalid';
  const from =
    e.CLOUDFLARE_EMAIL_SENDER_EMAIL || 'notifications@example.invalid';
  const real = (value: string) =>
    !!value &&
    !/example\.(?:invalid|com)|localhost|127\.0\.0\.1|placeholder|replace_with|<|>/i.test(
      value
    );
  const publicReady = (() => {
    try {
      const u = new URL(publicUrl);
      return (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        real(u.hostname)
      );
    } catch {
      return false;
    }
  })();
  const env = (key: string) => !!e[key]?.trim() && real(e[key]!);
  const emailChecks = [
    { key: 'enabled', ready: mode !== 'disabled' },
    { key: 'site', ready: publicReady },
    {
      key: 'sender',
      ready: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from) && real(from),
    },
    {
      key: 'account',
      ready:
        env('CLOUDFLARE_EMAIL_ACCOUNT_ID') ||
        !!(globalThis as { __CF_ENV__?: { EMAIL?: unknown } }).__CF_ENV__
          ?.EMAIL,
    },
    {
      key: 'credential',
      ready:
        env('CLOUDFLARE_EMAIL_API_TOKEN') ||
        !!(globalThis as { __CF_ENV__?: { EMAIL?: unknown } }).__CF_ENV__
          ?.EMAIL,
    },
    { key: 'encryption', ready: env('CONFIG_ENCRYPTION_KEY') },
  ];
  const whatsappChecks = [
    { key: 'enabled', ready: mode !== 'disabled' },
    { key: 'site', ready: publicReady },
    {
      key: 'business',
      ready:
        env('WHATSAPP_WABA_ID') &&
        env('WHATSAPP_PHONE_NUMBER_ID') &&
        /^\+?[1-9]\d{6,14}$/.test(e.WHATSAPP_BUSINESS_NUMBER || ''),
    },
    {
      key: 'credential',
      ready:
        env('WHATSAPP_ACCESS_TOKEN') &&
        env('WHATSAPP_APP_SECRET') &&
        env('WHATSAPP_WEBHOOK_VERIFY_TOKEN'),
    },
    {
      key: 'version',
      ready: /^v\d{1,3}\.\d+$/.test(e.WHATSAPP_GRAPH_API_VERSION || ''),
    },
    {
      key: 'templates',
      ready:
        env('WHATSAPP_TEMPLATE_IMPORTANT') &&
        env('WHATSAPP_TEMPLATE_DIGEST') &&
        env('WHATSAPP_TEMPLATE_TEST'),
    },
    { key: 'encryption', ready: env('CONFIG_ENCRYPTION_KEY') },
  ];
  const status = (checks: { key: string; ready: boolean }[]) => ({
    ready: checks.every((x) => x.ready),
    reason: checks.find((x) => !x.ready)?.key || 'configured',
    checks,
  });
  return {
    mode,
    publicUrl,
    from,
    channels: { email: status(emailChecks), whatsapp: status(whatsappChecks) },
  };
}
export function testRecipientAllowed(
  channel: NotificationChannel,
  address: string
) {
  if (notificationConfig().mode === 'live') return true;
  const key =
    channel === 'email' ? 'NOTIFY_TEST_EMAILS' : 'NOTIFY_TEST_WHATSAPP_NUMBERS';
  return (process.env[key] || '')
    .split(',')
    .map((x) =>
      x
        .trim()
        .toLowerCase()
        .replace(channel === 'whatsapp' ? /^\+/ : /$^/, '')
    )
    .includes(
      address.toLowerCase().replace(channel === 'whatsapp' ? /^\+/ : /$^/, '')
    );
}
export function verifyNotificationSignature(
  raw: Uint8Array,
  signature: string | null
) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature))
    return false;
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  return timingSafeEqual(
    Buffer.from(expected),
    Buffer.from(signature.slice(7))
  );
}
export type NotificationSendResult = {
  status: 'accepted' | 'delivered' | 'failed' | 'unknown';
  reason?: string;
  providerId?: string;
};
export async function sendNotificationMessage(
  channel: NotificationChannel,
  to: string,
  text: string,
  options: {
    subject: string;
    link: string;
    language: 'zh' | 'en';
    kind: string;
  }
): Promise<NotificationSendResult> {
  const config = notificationConfig();
  if (!config.channels[channel].ready)
    return { status: 'failed', reason: 'notConfigured' };
  if (!testRecipientAllowed(channel, to))
    return { status: 'failed', reason: 'testRecipient' };
  try {
    if (channel === 'email') {
      const binding = (
        globalThis as {
          __CF_ENV__?: {
            EMAIL?: {
              send: (data: unknown) => Promise<{ messageId?: string }>;
            };
          };
        }
      ).__CF_ENV__?.EMAIL;
      if (binding) {
        const result = await binding.send({
          from: config.from,
          to,
          subject: options.subject,
          text,
        });
        return { status: 'accepted', providerId: result.messageId };
      }
      const provider = new CloudflareEmailProvider({
        apiToken: process.env.CLOUDFLARE_EMAIL_API_TOKEN!,
        accountId: process.env.CLOUDFLARE_EMAIL_ACCOUNT_ID!,
        defaultFrom: config.from,
      });
      const html =
        '<p>' +
        text
          .replace(
            /[&<>"']/g,
            (c) =>
              ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;',
              })[c]!
          )
          .replace(/\n/g, '<br>') +
        '</p>';
      const result = await provider.sendEmail({
        to,
        subject: options.subject,
        text,
        html,
      });
      if (!result.success)
        return {
          status:
            result.error === 'Request outcome unknown' ||
            (result.statusCode || 0) >= 500 ||
            result.deliveries?.some((x) => x.status === 'unknown')
              ? 'unknown'
              : 'failed',
          reason:
            result.statusCode === 429
              ? 'rateLimited'
              : result.error === 'Request outcome unknown' ||
                  (result.statusCode || 0) >= 500 ||
                  result.deliveries?.some((x) => x.status === 'unknown')
                ? 'uncertain'
                : 'providerRejected',
        };
      return {
        status:
          result.deliveries?.[0]?.status === 'delivered'
            ? 'delivered'
            : 'accepted',
        providerId: result.messageId,
      };
    }
    const template =
      process.env[
        options.kind === 'test'
          ? 'WHATSAPP_TEMPLATE_TEST'
          : options.kind === 'digest'
            ? 'WHATSAPP_TEMPLATE_DIGEST'
            : 'WHATSAPP_TEMPLATE_IMPORTANT'
      ];
    const response = await fetch(
      `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_API_VERSION}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: to.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: template,
            language: { code: options.language === 'zh' ? 'zh_CN' : 'en' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: text.replace(/\s+/g, ' ').trim() },
                ],
              },
              {
                type: 'button',
                sub_type: 'url',
                index: '0',
                parameters: [{ type: 'text', text: options.link }],
              },
            ],
          },
        }),
      }
    );
    if (!response.ok)
      return {
        status: response.status >= 500 ? 'unknown' : 'failed',
        reason:
          response.status === 429
            ? 'rateLimited'
            : response.status >= 500
              ? 'uncertain'
              : 'providerRejected',
      };
    const body = await response.json();
    const id = body?.messages?.[0]?.id;
    return id
      ? { status: 'accepted', providerId: id }
      : { status: 'unknown', reason: 'uncertain' };
  } catch {
    return { status: 'unknown', reason: 'uncertain' };
  }
}
