import { apiGet, apiPost } from './api-client';

export const readHolidays = <T>(
  companyId: string,
  view: string,
  params: Record<string, string> = {},
  signal?: AbortSignal
) =>
  apiGet<T>(
    '/api/hr/holiday-observances?' +
      new URLSearchParams({ companyId, view, ...params }),
    { signal }
  );
export const previewHolidays = <T>(
  companyId: string,
  action: 'observance.preview' | 'observance.cancelPreview',
  data: unknown,
  signal?: AbortSignal
) =>
  apiPost<T>(
    '/api/hr/holiday-observances',
    { companyId, action, data },
    { signal }
  );
