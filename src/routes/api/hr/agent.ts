import { createFileRoute } from '@tanstack/react-router';
import { runAgentTurn } from '@/server/hr/agent';
import { AgentError } from '@/server/hr/agent-provider';
import {
  agentConfiguration,
  cancelProposal,
  conversationView,
  createConversation,
  listConversations,
} from '@/server/hr/agent-store';
import {
  confirmAgentAction,
  prepareAgentAction,
} from '@/server/hr/agent-tools';
import { hrRequestLocale } from '@/server/hr/error-localization';
import {
  authenticatedUser,
  errorResponse,
  limitedBody,
} from '@/server/hr/http';
import { hrDictionary } from '@/server/hr/localized-text';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { respData, respErr } from '@/lib/resp';

function failure(error: unknown, request: Request) {
  if (!(error instanceof AgentError)) return errorResponse(error, request);
  const locale = hrRequestLocale(request);
  const dictionary = hrDictionary(locale);
  return respErr(
    dictionary['hr.assistant.error.' + error.key] ||
      dictionary['hr.assistant.error.generic'],
    {
      status: error.status,
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Language': locale,
      },
    }
  );
}
const envelope = z
  .object({
    companyId: z.string().min(1).max(100),
    mode: z.enum(['create', 'send', 'prepare_contact', 'confirm', 'cancel']),
    data: z.record(z.string(), z.unknown()),
  })
  .strict();
export const Route = createFileRoute('/api/hr/agent')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = await authenticatedUser(request);
          const search = new URL(request.url).searchParams;
          const ctx = await getContext(user.id, search.get('companyId') || '');
          const status = (await agentConfiguration(ctx)).status;
          const id = search.get('conversationId');
          return respData(
            id
              ? { status, conversation: await conversationView(ctx, id) }
              : { status, conversations: await listConversations(ctx) },
            { headers: { 'Cache-Control': 'private, no-store' } }
          );
        } catch (error) {
          return failure(error, request);
        }
      },
      POST: async ({ request }) => {
        try {
          const user = await authenticatedUser(request, true);
          const body = envelope.parse(
            JSON.parse(
              new TextDecoder().decode(await limitedBody(request, 96 * 1024))
            )
          );
          const ctx = await getContext(user.id, body.companyId),
            locale = hrRequestLocale(request);
          let result: unknown;
          if (body.mode === 'create')
            result = await createConversation(
              ctx,
              z
                .object({ title: z.string().trim().min(1).max(80) })
                .strict()
                .parse(body.data).title
            );
          else if (body.mode === 'prepare_contact') {
            const input = z
              .object({
                conversationId: z.string().min(1).max(100),
                channel: z.enum(['email', 'whatsapp']),
                address: z.string().trim().min(1).max(254),
                consent: z.literal(true),
              })
              .strict()
              .parse(body.data);
            const { conversationId, ...data } = input;
            result = await prepareAgentAction(
              ctx,
              conversationId,
              {},
              {
                action: 'notification.endpoint.save',
                data,
              },
              locale
            );
          } else if (body.mode === 'send')
            result = await runAgentTurn(ctx, body.data, locale);
          else {
            const input = z
              .object({
                id: z.string().min(1).max(100),
                version: z.number().int().positive(),
              })
              .strict()
              .parse(body.data);
            result =
              body.mode === 'confirm'
                ? await confirmAgentAction(ctx, input.id, input.version, locale)
                : await cancelProposal(ctx, input.id, input.version);
          }
          return respData(result, {
            headers: { 'Cache-Control': 'private, no-store' },
          });
        } catch (error) {
          return failure(error, request);
        }
      },
    },
  },
});
