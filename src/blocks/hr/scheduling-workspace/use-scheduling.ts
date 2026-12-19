import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type {
  ScheduleAction,
  ScheduleConfiguration,
} from '@/config/hr/scheduling';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';

import { st } from './common';

export interface ScheduleContext {
  companyId: string;
  userId: string;
}
export const schedulingUrl = (
  companyId: string,
  view: string,
  params: Record<string, string> = {}
) =>
  '/api/hr/scheduling?' + new URLSearchParams({ companyId, view, ...params });
export function useScheduleQuery<T>(
  ctx: ScheduleContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: ['scheduling', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      apiGet<T>(schedulingUrl(ctx.companyId, view, params), { signal }),
    enabled,
    gcTime: 0,
    retry: false,
  });
}
export function useScheduleConfiguration(ctx: ScheduleContext) {
  return useScheduleQuery<ScheduleConfiguration>(ctx, 'configuration');
}
export function useScheduleWrite(ctx: ScheduleContext) {
  const queryClient = useQueryClient();
  const keys = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: (command: {
      action: Exclude<ScheduleAction, 'preview'>;
      data: Record<string, unknown>;
    }) => {
      const fingerprint = JSON.stringify({ ...ctx, ...command });
      const key = keys.current.get(fingerprint) ?? crypto.randomUUID();
      keys.current.set(fingerprint, key);
      return apiPost<{ id: string }>('/api/hr/scheduling', {
        companyId: ctx.companyId,
        ...command,
        data: { ...command.data, idempotencyKey: key },
      });
    },
    onSuccess: async (_, command) => {
      keys.current.delete(JSON.stringify({ ...ctx, ...command }));
      toast.success(
        st(command.action === 'shift.publish' ? 'publishedNotice' : 'saved')
      );
      await queryClient.invalidateQueries({
        queryKey: ['scheduling', ctx.userId, ctx.companyId],
        predicate: (query) => query.queryKey[3] !== 'configuration',
      });
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      if (
        error instanceof ApiError &&
        [401, 403, 404].includes(error.httpStatus ?? 0)
      )
        await queryClient.invalidateQueries({
          queryKey: ['scheduling', ctx.userId, ctx.companyId],
        });
    },
  });
}
