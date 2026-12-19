import type { HrContext } from '@/config/hr/types';

import { AgentError } from '../agent-provider';
import { Row, rowsFor } from './records';

export function requiredRow(
  ctx: HrContext,
  snapshot: Record<string, unknown>,
  entity: string,
  id: unknown
) {
  const row = rowsFor(ctx, snapshot, entity).find((r) => r.id === id);
  if (!row) throw new AgentError('recordMissing', 404);
  return row;
}

export function validateRelations(
  ctx: HrContext,
  snapshot: Record<string, unknown>,
  data: Record<string, unknown>
) {
  const relationships = {
    personId: 'people',
    siteId: 'sites',
    applicationId: 'applications',
    advanceId: 'advances',
    payrollId: 'payrolls',
  };
  for (const [field, entity] of Object.entries(relationships))
    if (data[field]) requiredRow(ctx, snapshot, entity, data[field]);
  const members = (snapshot.members ?? []) as Row[];
  for (const field of ['foremanUserId', 'assigneeUserId'])
    if (
      data[field] &&
      !members.some((m) => m.userId === data[field]) &&
      !(ctx.role === 'foreman' && data[field] === ctx.userId)
    )
      throw new AgentError('recordMissing', 404);
}
