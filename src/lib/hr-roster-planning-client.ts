import { apiGet } from './api-client';

export const readRosterPlanning = <T>(
  companyId: string,
  view: string,
  params: Record<string, string> = {},
  signal?: AbortSignal
) =>
  apiGet<T>(
    '/api/hr/roster-planning?' +
      new URLSearchParams({ companyId, view, ...params }),
    { signal }
  );
