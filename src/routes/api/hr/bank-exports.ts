import { createFileRoute } from '@tanstack/react-router';
import { bankExportErrorResponse } from '@/server/hr/bank-export-errors';
import { authenticatedUser, HttpError, limitedBody } from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { atomic } from '@/core/db/atomic';
import {
  bankExportCommand,
  downloadBankExport,
  getBankExports,
  listBankComparisonReferences,
  previewBankComparison,
} from '@/modules/hr/bank-export';
import { previewPayrollSplitCandidate } from '@/modules/hr/bank-export/payment-split-candidate';
import { bankSessionGuard } from '@/modules/hr/bank-export/persistence';
import { previewSavedSplitRule } from '@/modules/hr/bank-export/saved-split-preview';
import {
  listOpenSplitPlanDrafts,
  listOpenSplitPlanPage,
  listSplitPlanDrafts,
  listSplitPlanPage,
} from '@/modules/hr/bank-export/split-plan-draft';
import { listSplitRules } from '@/modules/hr/bank-export/split-rule';
import { getContext, HrError, permissionGuard } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const query = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, query.get('companyId') ?? '');
    const artifactId = query.get('artifactId');
    if (artifactId)
      return respData(await downloadBankExport(ctx, artifactId, sessionId), {
        headers,
      });
    const result = await getBankExports(ctx);
    await atomic(() => [
      permissionGuard(ctx),
      bankSessionGuard(ctx, sessionId),
    ]);
    return respData(result, { headers });
  } catch (error) {
    return bankExportErrorResponse(error, request);
  }
}

export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.string().min(1).max(80),
      })
      .passthrough()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 128 * 1024))
        )
      );
    const { companyId, action, ...data } = body;
    // The in-flight recovery experiment lacks the trusted-session and
    // production authorization contract. Its test-only service gate must not
    // make these internal commands reachable over HTTP, even in test mode.
    if (
      [
        'batch.recoveryDraft.create',
        'batch.recoveryDraft.close',
        'batch.reconcileReviewedCandidate',
      ].includes(action)
    )
      throw new HttpError('Not found.', 404);
    const ctx = await getContext(user.id, companyId);
    // Public batch creation must include what the operator actually reviewed.
    // Legacy callers fail closed instead of silently selecting a newer account.
    if (
      ['batch.create', 'batch.createPartial'].includes(action) &&
      !Array.isArray(data.expectedRecipients)
    )
      throw new HrError('Payroll changed. Refresh and try again.', 409);
    const sessionId = [
      'profile.save',
      'beneficiary.save',
      'beneficiary.confirm',
      'splitRule.save',
      'splitPlan.draft',
      'splitPlan.cancel',
      'batch.create',
      'batch.createPartial',
      'batch.export',
      'batch.recordSubmission',
      'batch.reconcileItem',
      'batch.reopenReconciliation',
      'batch.releaseItem',
      'batch.cancel',
      'receipt.preview',
      'receipt.references',
    ].includes(action)
      ? await trustedNoticeSession(request, user.id)
      : undefined;
    return respData(
      action === 'splitPlan.page'
        ? await listSplitPlanPage(ctx, data)
        : action === 'splitPlan.openPage'
          ? await listOpenSplitPlanPage(ctx, data)
          : action === 'splitPlan.open'
            ? await listOpenSplitPlanDrafts(ctx, data)
            : action === 'splitPlan.list'
              ? await listSplitPlanDrafts(ctx, data)
              : action === 'splitRule.list'
                ? await listSplitRules(ctx, data)
                : action === 'splitRule.preview'
                  ? await previewSavedSplitRule(ctx, data)
                  : action === 'split.preview'
                    ? await previewPayrollSplitCandidate(ctx, data)
                    : action === 'receipt.preview'
                      ? await previewBankComparison(ctx, data, sessionId)
                      : action === 'receipt.references'
                        ? await listBankComparisonReferences(
                            ctx,
                            data,
                            sessionId
                          )
                        : await bankExportCommand(ctx, action, data, sessionId),
      { headers }
    );
  } catch (error) {
    return bankExportErrorResponse(error, request);
  }
}

export const Route = createFileRoute('/api/hr/bank-exports')({
  server: { handlers: { GET, POST } },
});
