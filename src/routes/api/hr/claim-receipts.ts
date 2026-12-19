import { createFileRoute } from '@tanstack/react-router';
import {
  downloadClaimReceipt,
  readClaimReceiptForm,
  unlinkedClaimUploads,
  uploadClaimReceipt,
} from '@/server/hr/claim-receipts';
import { authenticatedUser, errorResponse, HttpError } from '@/server/hr/http';

import { ClaimError } from '@/modules/hr/claims/types';
import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
function failure(error: unknown, request: Request) {
  if (error instanceof HttpError) {
    if (error.status === 413) return Response.json({code: -1, message: 'RECEIPT_SIZE'}, {status: 413, headers});
    if (error.message === 'Unsupported file type.' || error.message.endsWith('File content does not match its type.'))
      return Response.json({code: -1, message: 'RECEIPT_TYPE'}, {status: 400, headers});
  }
  if (error instanceof ClaimError)
    return Response.json(
      { code: -1, message: error.code },
      { status: error.status, headers }
    );
  return errorResponse(error, request);
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const form = await readClaimReceiptForm(request);
    const ctx = await getContext(user.id, String(form.get('companyId') || ''));
    return respData(await uploadClaimReceipt(ctx, form), { headers });
  } catch (error) {
    return failure(error, request);
  }
}
export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const q = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, q.get('companyId') || '');
    if (q.get('view') === 'unlinked')
      return respData(
        await unlinkedClaimUploads(ctx, q.get('requestId') || ''),
        { headers }
      );
    return await downloadClaimReceipt(
      ctx,
      q.get('requestId') || '',
      q.get('id') || ''
    );
  } catch (error) {
    return failure(error, request);
  }
}
export const Route = createFileRoute('/api/hr/claim-receipts')({
  server: { handlers: { GET, POST } },
});
