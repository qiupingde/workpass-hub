import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, apiGet, apiPost } from '@/lib/api-client';

import type { TemplateWorkspaceData, TenantWrite } from './types';

export const templateQueryKey = (userId: string, companyId?: string) =>
  ['tenant-templates', userId, companyId ?? 'new'] as const;

export function useTemplates(userId: string, companyId?: string) {
  return useQuery({
    queryKey: templateQueryKey(userId, companyId),
    queryFn: ({ signal }) =>
      apiGet<TemplateWorkspaceData>(
        '/api/hr/tenant-templates' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal }
      ),
    enabled: !!userId,
    retry: false,
    gcTime: 0,
  });
}

export function useTemplateWrite<T = unknown>(
  userId: string,
  companyId?: string
) {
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
    mutationFn: ({ action, data }: TenantWrite) => {
      const fingerprint = JSON.stringify({ userId, companyId, action, data });
      const idempotencyKey =
        keys.current.get(fingerprint) ?? crypto.randomUUID();
      keys.current.set(fingerprint, idempotencyKey);
      return apiPost<T>('/api/hr/tenant-templates', {
        companyId,
        action,
        data:
          action === 'company.create' || action === 'template.apply'
            ? { ...data, idempotencyKey }
            : data,
      });
    },
    onSuccess: async (_, variables) => {
      if (!active.current || variables.action === 'template.preview') return;
      keys.current.clear();
      await client.invalidateQueries({
        queryKey: templateQueryKey(userId, companyId),
      });
      await client.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === 'hr-workspace' || query.queryKey[0] === 'hr',
      });
    },
    onError: async (error) => {
      if (
        active.current &&
        error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.httpStatus ?? 0)
      ) {
        await client.invalidateQueries({
          queryKey: templateQueryKey(userId, companyId),
        });
      }
    },
  });
}
