import type {
  WorkLimitOperation,
  WorkLimitPreview,
} from '@/config/hr/work-limits';

import { apiGet, apiPost } from './api-client';

export const workLimitsUrl = (
  companyId: string,
  view: string,
  params: Record<string, string> = {}
) =>
  '/api/hr/work-limits?' + new URLSearchParams({ companyId, view, ...params });
export const readWorkLimits = <T>(
  companyId: string,
  view: string,
  params: Record<string, string> = {},
  signal?: AbortSignal
) => apiGet<T>(workLimitsUrl(companyId, view, params), { signal });
export const previewWorkLimits = (
  companyId: string,
  operation: WorkLimitOperation
) =>
  apiPost<WorkLimitPreview>('/api/hr/work-limits', {
    companyId,
    action: 'preview',
    data: { operation },
  });
