import { apiGet, apiPost } from './api-client';

export const readLeaveEntitlements = <T>(
  companyId: string,
  view: string,
  params: Record<string, string> = {},
  signal?: AbortSignal,
  format?: 'roster-v2'
) =>
  apiGet<T>(
    '/api/hr/leave-entitlements?' +
      new URLSearchParams({ companyId, view, ...params }),
    {
      signal,
      ...(format ? { headers: { 'X-WorkPass-Leave-Format': format } } : {}),
    }
  );
export const previewLeaveEntitlements = <T>(
  companyId: string,
  action: string,
  data: unknown,
  signal?: AbortSignal,
  format?: 'roster-v2'
) =>
  apiPost<T>(
    '/api/hr/leave-entitlements',
    { companyId, action, data },
    {
      signal,
      ...(format ? { headers: { 'X-WorkPass-Leave-Format': format } } : {}),
    }
  );
