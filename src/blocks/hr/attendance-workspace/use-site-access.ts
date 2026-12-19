import { useEffect, useRef } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';

import type { AttendanceSiteAccess } from '@/config/hr/attendance';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';

import { attendanceUrl, type AttendanceContext } from './use-attendance';

export type EmployeeSiteAccess = AttendanceSiteAccess;

export const siteAccessKey = (ctx: AttendanceContext, personId: string) =>
  ['attendance', ctx.userId, ctx.companyId, 'site-access', personId] as const;

/** A transient refresh is not evidence that access was revoked. Retained data
 * is read-only until the authority read succeeds again. Validated denials clear
 * the mounted subtree, matching the work-limit recovery policy.
 */
type AttendanceReadSnapshot = {
  data: unknown;
  error: unknown;
  isFetching: boolean;
  isPaused?: boolean;
};
export function attendanceReadState(
  query: AttendanceReadSnapshot,
  deniedBefore = false
) {
  const rejected =
    query.error instanceof ApiError &&
    query.error.responseValidated &&
    [401, 403, 404].includes(query.error.httpStatus ?? 0);
  // Offline queries can be paused without fetching or an error. They have not
  // revalidated authority and cannot resurrect data already denied by the API.
  const pendingRead = query.isFetching || !!query.isPaused;
  const denied =
    rejected ||
    (deniedBefore &&
      (query.data === undefined || pendingRead || !!query.error));
  return {
    keepData: query.data !== undefined && !denied,
    locked: query.data === undefined || pendingRead || !!query.error,
    denied,
  };
}

// The denial latch belongs to the cached query, not to one mounted component:
// leaving and re-entering an editor while the denied data is still cached must
// not let a later transient failure show that data again. Once the query is
// garbage collected its data is gone too, so the latch can go with it.
const deniedQueries = new WeakMap<Query, boolean>();
export function useAttendanceAuthority(
  query: AttendanceReadSnapshot,
  queryKey: QueryKey
) {
  const cached = useQueryClient()
    .getQueryCache()
    .find({ queryKey, exact: true });
  const deniedBefore = useRef(false);
  const state = attendanceReadState(
    query,
    cached ? (deniedQueries.get(cached) ?? false) : deniedBefore.current
  );
  if (cached) deniedQueries.set(cached, state.denied);
  deniedBefore.current = state.denied;
  return state;
}

export function invalidateAttendanceBoot(
  client: QueryClient,
  ctx: AttendanceContext
) {
  return client.invalidateQueries({
    queryKey: ['attendance-companies', ctx.userId],
    predicate: ({ queryKey, state }) => {
      const boot = state.data as
        | { company?: { id: string } | null }
        | undefined;
      return (
        queryKey[2] === ctx.companyId ||
        (queryKey[2] === '' && boot?.company?.id === ctx.companyId)
      );
    },
  });
}

export function useSiteAccess(ctx: AttendanceContext, personId: string) {
  return useQuery({
    queryKey: siteAccessKey(ctx, personId),
    queryFn: ({ signal }) =>
      apiGet<EmployeeSiteAccess>(
        attendanceUrl(ctx.companyId, 'site-access', { personId }),
        { signal }
      ),
    enabled: !!personId,
    retry: false,
    gcTime: 0,
  });
}

export function useSiteAccessWrite(ctx: AttendanceContext) {
  const client = useQueryClient();
  const active = useRef(true);
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return useMutation({
    mutationFn: (draft: EmployeeSiteAccess) => {
      const data = {
        personId: draft.personId,
        mode: draft.mode,
        version: draft.version,
        siteIds: draft.mode === 'company_all' ? [] : [...draft.siteIds].sort(),
      };
      const fingerprint = JSON.stringify({ ...ctx, ...data });
      const idempotencyKey =
        keys.current.get(fingerprint) ?? crypto.randomUUID();
      keys.current.set(fingerprint, idempotencyKey);
      return apiPost<EmployeeSiteAccess>('/api/hr/attendance', {
        companyId: ctx.companyId,
        action: 'site-access.save',
        data: { ...data, idempotencyKey },
      });
    },
    onSuccess: async (result) => {
      keys.current.clear();
      if (!active.current) return;
      client.setQueryData(siteAccessKey(ctx, result.personId), result);
      await client.invalidateQueries({
        queryKey: ['attendance', ctx.userId, ctx.companyId],
      });
    },
    onError: async (error: Error, draft) => {
      if (
        active.current &&
        error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.httpStatus ?? 0)
      ) {
        await client.invalidateQueries({
          queryKey: siteAccessKey(ctx, draft.personId),
        });
        await client.invalidateQueries({
          queryKey: ['attendance', ctx.userId, ctx.companyId, 'configuration'],
        });
        if ([401, 403].includes(error.httpStatus ?? 0)) {
          await invalidateAttendanceBoot(client, ctx);
        }
      }
    },
  });
}
