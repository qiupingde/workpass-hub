import type { HrContext } from '@/config/hr/types';

import { approvePayroll } from './approval';
import { savePayrollClaimSetting } from './claim-tenant-setting';
import { previewPayroll, savePayrollDraft } from './drafts';
import { policyCommand } from './policies';
import {
  acknowledgePayroll,
  publishPayroll,
  withdrawPublication,
} from './publications';
import { HrError } from './shared';
import { voidPayroll } from './voids';

export { getPayrollSettlement } from './reads';
export async function payrollSettlementCommand(
  ctx: HrContext,
  action: string,
  raw: Record<string, unknown>
): Promise<unknown> {
  if (action === 'claimSetting.save') return savePayrollClaimSetting(ctx, raw);
  if (action.startsWith('policy.')) return policyCommand(ctx, action, raw);
  if (action === 'preview') return previewPayroll(ctx, raw);
  if (action === 'draft.create' || action === 'draft.refresh')
    return savePayrollDraft(ctx, action, raw);
  if (action === 'approve') return approvePayroll(ctx, raw);
  if (action === 'void' || action === 'voidAndReopen')
    return voidPayroll(ctx, action, raw);
  if (action === 'publication.publish') return publishPayroll(ctx, raw);
  if (action === 'publication.withdraw') return withdrawPublication(ctx, raw);
  if (action === 'acknowledge') return acknowledgePayroll(ctx, raw);
  throw new HrError('Unknown payroll settlement action.');
}
