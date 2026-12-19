import type { HrContext } from '@/config/hr/types';

import { observanceCommand } from './commands';
import { receipt } from './persistence';
import * as reads from './reads';
import { HrError } from './shared';

export { observanceCommand as holidayObservanceCommand };
export async function getHolidayObservances(
  ctx: HrContext,
  params: Record<string, unknown> | URLSearchParams
) {
  const raw =
    params instanceof URLSearchParams ? Object.fromEntries(params) : params;
  switch (raw.view ?? 'configuration') {
    case 'configuration':
      return reads.configuration(ctx);
    case 'people':
      return reads.people(ctx, raw);
    case 'occurrences':
      return reads.occurrences(ctx, raw);
    case 'observances':
      return reads.observances(ctx, raw);
    case 'observance':
      return reads.observance(ctx, raw.id);
    case 'days':
      return reads.days(ctx, raw);
    case 'impacts':
      return reads.impacts(ctx, raw);
    case 'receipt':
      return receipt(ctx, raw.requestKey);
    default:
      throw new HrError('Unknown personal holiday view.');
  }
}
