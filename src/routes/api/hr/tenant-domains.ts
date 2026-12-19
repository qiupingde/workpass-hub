import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  listTenantDomains,
  tenantDomainCommand,
} from '@/modules/hr/tenant-domains';
import { respData } from '@/lib/resp';

const responseOptions = { headers: { 'Cache-Control': 'private, no-store' } };
const companyIdSchema = z.string().min(1).max(100);
const commandSchema = z.discriminatedUnion('action', [
  z
    .object({
      companyId: companyIdSchema,
      action: z.literal('add'),
      hostname: z.string().min(1).max(255),
    })
    .strict(),
  z
    .object({
      companyId: companyIdSchema,
      action: z.enum(['rotate', 'verify', 'enable', 'disable', 'remove']),
      id: z.string().min(1).max(100),
      version: z.number().int().positive(),
    })
    .strict(),
]);

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const companyId = companyIdSchema.parse(
      new URL(request.url).searchParams.get('companyId')
    );
    const ctx = await getContext(user.id, companyId);
    return respData(await listTenantDomains(ctx), responseOptions);
  } catch (error) {
    return errorResponse(error, request);
  }
}

export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const { companyId, ...command } = commandSchema.parse(
      JSON.parse(new TextDecoder().decode(await limitedBody(request, 4096)))
    );
    const ctx = await getContext(user.id, companyId);
    return respData(await tenantDomainCommand(ctx, command), responseOptions);
  } catch (error) {
    return errorResponse(error, request);
  }
}

export const Route = createFileRoute('/api/hr/tenant-domains')({
  server: { handlers: { GET, POST } },
});
