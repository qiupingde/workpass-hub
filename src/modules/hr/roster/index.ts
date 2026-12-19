import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { capturePlan } from './capture';
import {
  cancelPlan,
  dayLock,
  editPlan,
  previewPlan,
  publishPlan,
} from './commands';
import {
  candidates,
  configuration,
  day,
  history,
  itemList,
  memberList,
  planDetail,
  planList,
  siteList,
  sourceDetail,
  teamList,
} from './reads';
import { manager, receipt } from './shared';
import { teamCommand } from './teams';

export async function getRoster(
  ctx: HrContext,
  query: Record<string, unknown> | URLSearchParams
) {
  const raw =
    query instanceof URLSearchParams ? Object.fromEntries(query) : query;
  switch (raw.view) {
    case 'configuration':
      return configuration(ctx);
    case 'teams':
      return teamList(ctx, raw);
    case 'members':
      return memberList(ctx, raw);
    case 'sites':
      return siteList(ctx, raw);
    case 'candidates':
      return candidates(ctx, raw);
    case 'plans':
      return planList(ctx, raw);
    case 'plan':
      return planDetail(ctx, raw);
    case 'items':
      return itemList(ctx, raw);
    case 'day':
      return day(ctx, raw);
    case 'source':
      return sourceDetail(ctx, raw);
    case 'history':
      return history(ctx, raw);
    case 'receipt':
      return receipt(ctx, raw.requestKey);
    default:
      throw new HrError('Unknown roster view.');
  }
}
export async function rosterCommand(
  ctx: HrContext,
  action: string,
  data: unknown
) {
  await manager(ctx);
  switch (action) {
    case 'team.save':
    case 'member.save':
      return teamCommand(ctx, action, data);
    case 'plan.create':
    case 'plan.copy':
    case 'plan.withdraw':
      return capturePlan(ctx, action, data);
    case 'plan.update':
      return editPlan(ctx, data);
    case 'plan.preview':
      return previewPlan(ctx, data);
    case 'plan.publish':
      return publishPlan(ctx, data);
    case 'plan.cancel':
      return cancelPlan(ctx, data);
    case 'day.lock':
    case 'day.unlock':
      return dayLock(ctx, action, data);
    default:
      throw new HrError('Unknown roster action.');
  }
}
