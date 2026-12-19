import { z } from 'zod';

import type { HrContext } from '@/config/hr/types';

import { cashReturn } from './cash-returns';
import { approveAdjustment, cancelDraft, saveDraft } from './commands';
import {
  cancelLeaveSourceDraft,
  createLeaveSourceDraft,
  leaveSourceDetail,
  listLeaveSourceDrafts,
  prepareLeaveSource,
} from './leave-source';
import { approveLateLeaveSource } from './leave-source-approval';
import {
  decideSourceMonth,
  decideSourceMonthRevocation,
  proposeSourceMonth,
  proposeSourceMonthRevocation,
} from './leave-source-month';
import {
  publishLeaveSource,
  withdrawLeaveSource,
} from './leave-source-publications';
import { prepareAdjustment } from './preview';
import { publishFinancialSnapshot } from './public-financial';
import {
  acknowledgeAdjustment,
  publishAdjustment,
  withdrawAdjustment,
} from './publications';
import {
  caseRow,
  CHANGED_ADJUSTMENT,
  current,
  HrError,
  id,
  intentSchema,
  manager,
  paging,
  version,
} from './shared';
import { sourceCashReturn } from './source-cash-returns';

export { getPayrollAdjustments } from './reads';
export async function payrollAdjustmentCommand(
  ctx: HrContext,
  action: string,
  raw: Record<string, unknown>
): Promise<unknown> {
  await current(ctx);
  if (action === 'leaveSource.monthRevocation.propose')
    return proposeSourceMonthRevocation(ctx, raw);
  if (action === 'leaveSource.monthRevocation.approve')
    return decideSourceMonthRevocation(ctx, 'approve', raw);
  if (action === 'leaveSource.monthRevocation.cancel')
    return decideSourceMonthRevocation(ctx, 'cancel', raw);
  if (action === 'leaveSource.month.propose')
    return proposeSourceMonth(ctx, raw);
  if (action === 'leaveSource.month.approve')
    return decideSourceMonth(ctx, 'approve', raw);
  if (action === 'leaveSource.month.cancel')
    return decideSourceMonth(ctx, 'cancel', raw);
  if (action === 'leaveSource.publication.publish')
    return publishLeaveSource(ctx, raw);
  if (action === 'leaveSource.publication.withdraw')
    return withdrawLeaveSource(ctx, raw);
  if (action === 'financialSnapshot.publish')
    return publishFinancialSnapshot(ctx, raw);
  if (action === 'leaveSource.preview')
    return (await prepareLeaveSource(ctx, raw)).result;
  if (action === 'leaveSource.draft.create')
    return createLeaveSourceDraft(ctx, raw);
  if (action === 'leaveSource.draft.cancel')
    return cancelLeaveSourceDraft(ctx, raw);
  if (action === 'leaveSource.approve') return approveLateLeaveSource(ctx, raw);
  if (action === 'leaveSource.detail') return leaveSourceDetail(ctx, raw);
  if (action === 'leaveSource.list') return listLeaveSourceDrafts(ctx, raw);
  if (action === 'preview') {
    await manager(ctx);
    const page = z.coerce.number().int().min(1).max(100000).default(1);
    const data = z
      .object({
        intent: intentSchema,
        caseId: id.optional(),
        expectedVersion: version.optional(),
        expectedSourceFingerprint: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        linePage: page,
        sourcePage: page,
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      })
      .strict()
      .parse(raw);
    if ((data.caseId === undefined) !== (data.expectedVersion === undefined))
      throw new HrError('A draft preview needs its exact case and version.');
    const c = data.caseId ? await caseRow(ctx, data.caseId) : null;
    if (
      c &&
      (c.status !== 'draft' ||
        c.version !== data.expectedVersion ||
        c.originalPayrollId !== data.intent.originalPayrollId)
    )
      throw new HrError(CHANGED_ADJUSTMENT, 409);
    const prepared = await prepareAdjustment(ctx, data.intent);
    if (
      data.expectedSourceFingerprint &&
      data.expectedSourceFingerprint !== prepared.sourceFingerprint
    )
      throw new HrError(
        'Payroll adjustment inputs changed. Preview again.',
        409
      );
    if (c && (await caseRow(ctx, c.id)).version !== c.version)
      throw new HrError(CHANGED_ADJUSTMENT, 409);
    await manager(ctx);
    return prepared.preview(data.linePage, data.sourcePage, data.pageSize);
  }
  if (action === 'draft.create' || action === 'draft.refresh')
    return saveDraft(ctx, action, raw);
  if (action === 'approve') return approveAdjustment(ctx, raw);
  if (action === 'cancel') return cancelDraft(ctx, raw);
  if (action === 'publication.publish') return publishAdjustment(ctx, raw);
  if (action === 'publication.withdraw') return withdrawAdjustment(ctx, raw);
  if (action === 'acknowledge') return acknowledgeAdjustment(ctx, raw);
  if (action === 'cashReturn.create' || action === 'cashReturn.reverse')
    return cashReturn(ctx, action, raw);
  if (
    action === 'cashReturn.source.create' ||
    action === 'cashReturn.source.reverse'
  )
    return sourceCashReturn(ctx, action, raw);
  throw new HrError('Unknown payroll adjustment action.');
}
