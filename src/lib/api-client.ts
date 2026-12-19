// Typed client for the app's REST endpoints (src/routes/api/**).
// Unwraps the resp.ts envelope: { code: 0 | -1, message, data? }.
import { m } from '@/paraglide/messages.js';
import { getLocale, localizeHref } from '@/paraglide/runtime.js';

import {
  currentWorkLimitIdentity,
  isWorkLimitReason,
  notifyWorkLimitSuccess,
  presentWorkLimitIntent,
  workLimitOperation,
} from './hr-work-limit-intent';

export class ApiError extends Error {
  constructor(
    public code: number,
    message: string,
    public data?: unknown,
    public httpStatus?: number,
    public reasonCode?: string,
    public responseValidated = false
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface PageResult<T> {
  items: T[];
  total: number;
}

export interface PageParams {
  page: number;
  pageSize: number;
  search?: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const hrRequest = /^\/api\/hr(?:\/|\?|$)/.test(url);
  const locale = hrRequest ? getLocale() : 'en';
  const fallback = m['common.request_failed']();
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...init?.headers,
      ...(hrRequest ? { 'X-HR-Locale': locale } : {}),
    },
  }).catch((error: unknown) => {
    if (!hrRequest || (error instanceof Error && error.name === 'AbortError'))
      throw error;
    throw new ApiError(-1, fallback);
  });
  let responseValidated = false;
  const json: Record<string, any> = await res
    .json()
    .then((value: unknown) => {
      responseValidated =
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        'code' in value &&
        value.code === -1 &&
        'message' in value &&
        typeof value.message === 'string' &&
        value.message.length > 0;
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, any>)
        : { code: -1, message: fallback };
    })
    .catch(() => ({
      code: -1,
      message: hrRequest ? fallback : res.statusText || 'Request failed',
    }));
  if (json.code !== 0) {
    // Administrator-issued staff password: send the user to replace it.
    if (
      hrRequest &&
      json.reasonCode === 'staff_password_change_required' &&
      typeof window !== 'undefined' &&
      !/\/change-password(?:$|[?#])/.test(window.location.pathname)
    ) {
      const back = window.location.pathname + window.location.search;
      window.location.assign(
        localizeHref('/change-password?callbackUrl=' + encodeURIComponent(back))
      );
    }
    throw new ApiError(
      json.code ?? -1,
      json.message || (hrRequest ? fallback : 'Request failed'),
      json.data,
      res.status,
      [
        'work_limit_exceeded',
        'work_limit_source_changed',
        'payroll_upgrade_required',
        'payroll_import_source_changed',
        'payroll_import_capacity',
      ].includes(json.reasonCode)
        ? json.reasonCode
        : undefined,
      responseValidated
    );
  }
  // respOk() omits data entirely — callers expecting void get undefined.
  return json.data as T;
}

export const apiGet = <T>(url: string, init?: RequestInit) =>
  request<T>(url, init);

export const apiPost = async <T = void>(
  url: string,
  body?: unknown,
  init?: Pick<RequestInit, 'signal' | 'headers'>
): Promise<T> => {
  const captured = currentWorkLimitIdentity();
  const intent = workLimitOperation(url, body);
  try {
    const result = await request<T>(url, {
      ...init,
      method: 'POST',
      body: body == null ? undefined : JSON.stringify(body),
    });
    if (
      intent &&
      result &&
      typeof result === 'object' &&
      'outcome' in result &&
      result.outcome === 'blocked' &&
      'issues' in result &&
      Array.isArray(result.issues) &&
      result.issues.some(
        (issue) =>
          issue &&
          typeof issue === 'object' &&
          isWorkLimitReason({ reasonCode: issue.code })
      )
    )
      presentWorkLimitIntent(intent.operation, intent.companyId, captured);
    if (intent)
      notifyWorkLimitSuccess(
        result,
        intent.companyId,
        captured,
        intent.operation,
        !!(
          body &&
          typeof body === 'object' &&
          'data' in body &&
          body.data &&
          typeof body.data === 'object' &&
          'workLimitAuthorization' in body.data
        )
      );
    return result;
  } catch (error) {
    if (intent && error instanceof ApiError && isWorkLimitReason(error))
      presentWorkLimitIntent(intent.operation, intent.companyId, captured);
    throw error;
  }
};

export const apiPut = <T = void>(url: string, body?: unknown) =>
  request<T>(url, { method: 'PUT', body: JSON.stringify(body) });

export const apiPatch = <T = void>(url: string, body?: unknown) =>
  request<T>(url, { method: 'PATCH', body: JSON.stringify(body) });

export const apiDelete = <T = void>(url: string) =>
  request<T>(url, { method: 'DELETE' });

/** Browser supplies multipart boundaries; never set a JSON content type here. */
export const apiUpload = <T>(url: string, body: FormData) =>
  request<T>(url, { method: 'POST', body });

/** Binary uploads must not use the default JSON content type. */
export const apiPostBinary = <T>(
  url: string,
  body: Blob,
  signal?: AbortSignal,
  headers?: Record<string, string>
) =>
  request<T>(url, {
    method: 'POST',
    body,
    signal,
    headers: { ...headers, 'Content-Type': 'application/octet-stream' },
  });

// Query-string builder for paginated list endpoints.
export function pageQuery(base: string, p: PageParams) {
  const params = new URLSearchParams({
    page: String(p.page),
    pageSize: String(p.pageSize),
  });
  if (p.search) params.set('search', p.search);
  return `${base}?${params}`;
}

/**
 * Fetch every row of a paginated list (pickers, checklists). Admin list
 * endpoints cap pageSize at 100, so walk the pages instead of asking for more.
 */
export async function apiGetAll<T>(base: string): Promise<T[]> {
  const pageSize = 100;
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const res = await apiGet<PageResult<T>>(
      pageQuery(base, { page, pageSize })
    );
    items.push(...res.items);
    if (res.items.length < pageSize || items.length >= res.total) return items;
  }
}
