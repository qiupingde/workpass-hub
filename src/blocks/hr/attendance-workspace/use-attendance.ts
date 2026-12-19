import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { AttendanceAction } from '@/config/hr/attendance';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';

export interface AttendanceContext {
  userId: string;
  companyId: string;
}
export const attendanceUrl = (
  companyId: string,
  view: string,
  params: Record<string, string> = {}
) =>
  '/api/hr/attendance?' + new URLSearchParams({ companyId, view, ...params });
export const attendanceQueryKey = (
  ctx: AttendanceContext,
  view: string,
  params: Record<string, string> = {}
) => ['attendance', ctx.userId, ctx.companyId, view, params] as const;
export function useAttendanceQuery<T>(
  ctx: AttendanceContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: attendanceQueryKey(ctx, view, params),
    queryFn: ({ signal }) =>
      apiGet<T>(attendanceUrl(ctx.companyId, view, params), { signal }),
    enabled,
    retry: false,
    gcTime: 0,
  });
}
export function useAttendanceWrite<T = { id: string }>(ctx: AttendanceContext) {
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
    mutationFn: (command: {
      action: AttendanceAction;
      data: Record<string, unknown>;
    }) => {
      const fingerprint = JSON.stringify({ ...ctx, ...command });
      const key = keys.current.get(fingerprint) ?? crypto.randomUUID();
      keys.current.set(fingerprint, key);
      return apiPost<T>('/api/hr/attendance', {
        companyId: ctx.companyId,
        ...command,
        data: ['event.record', 'event.sync', 'calculation.preview'].includes(
          command.action
        )
          ? command.data
          : { ...command.data, idempotencyKey: key },
      });
    },
    onSuccess: async (_, command) => {
      keys.current.delete(JSON.stringify({ ...ctx, ...command }));
      if (active.current)
        await client.invalidateQueries({
          queryKey: ['attendance', ctx.userId, ctx.companyId],
        });
    },
    onError: async (error: Error) => {
      if (
        active.current &&
        error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.httpStatus ?? 0)
      )
        await client.invalidateQueries({
          queryKey: ['attendance', ctx.userId, ctx.companyId],
        });
    },
  });
}
