import type {
  WorkQuantityPreview,
  WorkQuantityPreviewInput,
} from '@/config/hr/work-quantities';

import { apiGet, apiPost } from './api-client';

export const readWorkQuantities = <T>(
  companyId: string,
  view: string,
  params: Record<string, string> = {},
  signal?: AbortSignal
) =>
  apiGet<T>(
    '/api/hr/work-quantities?' +
      new URLSearchParams({ companyId, view, ...params }),
    { signal }
  );
export const previewWorkQuantities = (
  companyId: string,
  data: WorkQuantityPreviewInput,
  signal?: AbortSignal
) =>
  apiPost<WorkQuantityPreview>(
    '/api/hr/work-quantities',
    { companyId, action: 'preview', data },
    { signal }
  );
