import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { planningCatalogCommand, planningCatalogRead } from './catalog';
import {
  currentForecast,
  planningAuxiliaryRead,
  planningConfiguration,
  publishedRead,
  runForecast,
} from './reads';
import {
  cancelRun,
  createRun,
  generateRun,
  publishRun,
  reviewRun,
  updateRun,
} from './runs';
import { manager } from './shared';

export async function getRosterPlanning(
  ctx: HrContext,
  raw: Record<string, unknown> | URLSearchParams
) {
  const q = raw instanceof URLSearchParams ? Object.fromEntries(raw) : raw,
    view = String(q.view ?? 'configuration');
  if (view === 'configuration') return planningConfiguration(ctx);
  if (['skills', 'qualifications', 'profiles', 'profile'].includes(view))
    return planningCatalogRead(ctx, view, q);
  if (view === 'forecast') return currentForecast(ctx, q);
  if (view === 'runForecast') return runForecast(ctx, q);
  if (view === 'publishedRuns' || view === 'publishedRun')
    return publishedRead(ctx, view, q);
  return planningAuxiliaryRead(ctx, view, q);
}
export async function rosterPlanningCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (
    action.startsWith('skill.') ||
    action.startsWith('qualification.') ||
    action.startsWith('profile.')
  )
    return planningCatalogCommand(ctx, action, raw);
  if (action === 'run.create') return createRun(ctx, raw);
  if (action === 'run.update') return updateRun(ctx, raw);
  if (action === 'run.generate') return generateRun(ctx, raw);
  if (action === 'run.review') return reviewRun(ctx, raw);
  if (action === 'run.publish') return publishRun(ctx, raw);
  if (action === 'run.cancel') return cancelRun(ctx, raw);
  throw new HrError('Unknown planning action.');
}
