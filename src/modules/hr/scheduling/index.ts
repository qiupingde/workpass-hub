import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { schedulingCommand } from './commands';
import { preview, saveSnapshot } from './preview';
import {
  assignmentList,
  configuration,
  month,
  people,
  shiftList,
  snapshotList,
} from './reads';

export async function getScheduling(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  switch (raw.view) {
    case 'configuration':
      return configuration(ctx);
    case 'shifts':
      return shiftList(ctx, raw);
    case 'people':
      return people(ctx, raw);
    case 'assignments':
      return assignmentList(ctx, raw);
    case 'month':
      return month(ctx, raw);
    case 'snapshots':
      return snapshotList(ctx, raw);
    default:
      throw new HrError('Unknown scheduling view.');
  }
}
export async function scheduleCommand(
  ctx: HrContext,
  action: string,
  data: unknown
) {
  if (action === 'preview') return preview(ctx, data);
  if (action === 'snapshot.save') return saveSnapshot(ctx, data);
  return schedulingCommand(ctx, action, data);
}
