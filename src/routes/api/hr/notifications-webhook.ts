import { timingSafeEqual } from 'node:crypto';
import { createFileRoute } from '@tanstack/react-router';
import { limitedBody } from '@/server/hr/http';
import { verifyNotificationSignature } from '@/server/hr/notification-provider';
import {
  receiveWhatsappBinding,
  whatsappDeliveryReceipt,
} from '@/server/hr/notifications';

const same = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const Route = createFileRoute('/api/hr/notifications-webhook')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const p = new URL(request.url).searchParams;
        const token = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
        if (
          !token ||
          p.get('hub.mode') !== 'subscribe' ||
          !same(p.get('hub.verify_token') || '', token)
        )
          return new Response('Forbidden', { status: 403 });
        return new Response(p.get('hub.challenge') || '', {
          headers: {
            'Content-Type': 'text/plain',
            'Cache-Control': 'no-store',
          },
        });
      },
      POST: async ({ request }) => {
        try {
          const raw = await limitedBody(request, 256 * 1024);
          if (
            !verifyNotificationSignature(
              raw,
              request.headers.get('x-hub-signature-256')
            )
          )
            return new Response('Forbidden', { status: 403 });
          const body = JSON.parse(new TextDecoder().decode(raw));
          if (body.object !== 'whatsapp_business_account')
            return new Response('Invalid event', { status: 400 });
          for (const entry of body.entry || []) {
            if (String(entry.id) !== process.env.WHATSAPP_WABA_ID) continue;
            for (const change of entry.changes || []) {
              const value = change.value;
              if (
                value?.metadata?.phone_number_id !==
                process.env.WHATSAPP_PHONE_NUMBER_ID
              )
                continue;
              for (const message of value.messages || [])
                if (
                  message.type === 'text' &&
                  typeof message.from === 'string' &&
                  typeof message.text?.body === 'string'
                )
                  await receiveWhatsappBinding(message.from, message.text.body);
              for (const status of value.statuses || [])
                if (
                  typeof status.id === 'string' &&
                  typeof status.status === 'string'
                )
                  await whatsappDeliveryReceipt(status.id, status.status);
            }
          }
          return new Response('OK');
        } catch {
          return new Response('Invalid event', { status: 400 });
        }
      },
    },
  },
});
