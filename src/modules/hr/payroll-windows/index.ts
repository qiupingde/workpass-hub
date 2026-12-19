import type { HrContext } from '@/config/hr/types';

import { approvePayroll } from '../payroll-settlement/approval';
import {
  acknowledgePayroll,
  publishPayroll,
  withdrawPublication,
} from '../payroll-settlement/publications';
import { HrError } from '../payroll-settlement/shared';
import { voidPayroll } from '../payroll-settlement/voids';
import { previewPayrollWindow, savePayrollWindowDraft } from './drafts';

export { getPayrollWindows } from './reads';
export async function payrollWindowsCommand(
  ctx: HrContext,
  action: string,
  raw: Record<string, unknown>
): Promise<unknown> {
  if (action === 'preview') return previewPayrollWindow(ctx, raw);
  if (action === 'draft.create' || action === 'draft.refresh')
    return savePayrollWindowDraft(ctx, action, raw);
  if (action === 'approve') return approvePayroll(ctx, raw, true);
  if (action === 'void' || action === 'voidAndReopen')
    return voidPayroll(ctx, action, raw, true);
  if (action === 'publication.publish') return publishPayroll(ctx, raw, true);
  if (action === 'publication.withdraw')
    return withdrawPublication(ctx, raw, true);
  if (action === 'acknowledge') return acknowledgePayroll(ctx, raw, true);
  throw new HrError('Unknown payroll window action.');
}
