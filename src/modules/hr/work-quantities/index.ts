import type { HrContext } from '@/config/hr/types';

import { receipt } from './persistence';
import {
  policyCommand,
  policyDetail,
  policyList,
  policyTest,
} from './policies';
import { quantityPreview } from './preview';
import {
  configuration,
  people,
  sourceList,
  statementDetail,
  statementList,
} from './reads';
import { HrError } from './shared';
import { statementCommand } from './statements';

export async function getWorkQuantities(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  switch (raw.view) {
    case 'configuration':
      return configuration(ctx);
    case 'people':
      return people(ctx, raw);
    case 'adjustmentPolicies':
      return policyList(ctx, 'adjustment', raw);
    case 'allowancePolicies':
      return policyList(ctx, 'allowance', raw);
    case 'adjustmentPolicy':
      return policyDetail(ctx, 'adjustment', raw.id);
    case 'allowancePolicy':
      return policyDetail(ctx, 'allowance', raw.id);
    case 'statements':
      return statementList(ctx, raw);
    case 'statement':
      return statementDetail(ctx, raw.id);
    case 'sources':
      return sourceList(ctx, raw);
    case 'receipt':
      return receipt(ctx, raw.requestKey);
    default:
      throw new HrError('Unknown work-quantity view.');
  }
}
export async function workQuantityCommand(
  ctx: HrContext,
  action: string,
  data: unknown
) {
  if (action === 'policy.test') return policyTest(ctx, data);
  if (action === 'preview') return quantityPreview(ctx, data);
  if (
    /^(adjustmentPolicy|allowancePolicy)\.(save|publish|deactivate)$/.test(
      action
    )
  )
    return policyCommand(ctx, action, data);
  if (/^statement\.(create|confirm|cancel|replace)$/.test(action))
    return statementCommand(ctx, action, data);
  throw new HrError('Unknown work-quantity action.');
}
