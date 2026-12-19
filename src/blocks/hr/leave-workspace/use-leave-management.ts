import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type {
  LeaveManagementCommand,
  LeaveManagementConfiguration,
} from '@/config/hr/leave-management';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';

import {
  fixedLeaveCapabilities,
  parseLeaveCapabilities,
  type LeaveCapabilities,
} from './capabilities';
import { lt } from './common';

type WithoutKey<T> = T extends { action: infer A; data: infer D }
  ? { action: A; data: Omit<D, 'idempotencyKey'> }
  : never;
export type ManagementDraft = WithoutKey<LeaveManagementCommand> & {
  format?: 'roster-v2';
};
export type SaveManagement = (
  command: ManagementDraft
) => Promise<{ id: string }>;

export function managementUrl(
  companyId: string,
  view: string,
  params: Record<string, string> = {}
) {
  return (
    '/api/hr/leave-management?' +
    new URLSearchParams({ companyId, view, ...params })
  );
}

export function useLeaveCapabilities(
  companyId: string,
  userId: string,
  sessionId: string
) {
  return useQuery({
    queryKey: ['leave-capabilities', userId, sessionId, companyId],
    queryFn: async ({ signal }) => {
      try {
        const result = await apiGet<unknown>(
          managementUrl(companyId, 'capabilities', {
            formats: 'fixed-v1,roster-v2',
          }),
          { signal }
        );
        return parseLeaveCapabilities(result, companyId, userId);
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.responseValidated &&
          [400, 404].includes(error.httpStatus ?? 0)
        )
          return fixedLeaveCapabilities;
        throw error;
      }
    },
    retry: false,
    gcTime: 0,
  });
}
export function useLeaveConfiguration(
  companyId: string,
  userId: string,
  sessionId = '',
  capability: LeaveCapabilities = fixedLeaveCapabilities,
  enabled = true
) {
  const format =
    capability.selectedFormat === 'roster-v2' && capability.roster.read
      ? 'roster-v2'
      : 'fixed-v1';
  return useQuery({
    queryKey: [
      'leave-management',
      userId,
      companyId,
      'configuration',
      sessionId,
      format,
    ],
    queryFn: ({ signal }) =>
      apiGet<LeaveManagementConfiguration>(
        managementUrl(companyId, 'configuration'),
        {
          signal,
          ...(format === 'roster-v2'
            ? { headers: { 'X-WorkPass-Leave-Format': format } }
            : {}),
        }
      ),
    enabled,
    retry: false,
    gcTime: 0,
  });
}

export function useManagementWrite(companyId: string) {
  const queryClient = useQueryClient();
  const keys = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: (command: ManagementDraft) => {
      const fingerprint = JSON.stringify({ companyId, ...command });
      let idempotencyKey = keys.current.get(fingerprint);
      if (!idempotencyKey) {
        idempotencyKey = crypto.randomUUID();
        keys.current.set(fingerprint, idempotencyKey);
      }
      return apiPost<{ id: string }>(
        '/api/hr/leave-management',
        {
          companyId,
          action: command.action,
          data: { ...command.data, idempotencyKey },
        },
        command.format === 'roster-v2'
          ? { headers: { 'X-WorkPass-Leave-Format': 'roster-v2' } }
          : undefined
      );
    },
    onSuccess: async (_result, command) => {
      keys.current.delete(JSON.stringify({ companyId, ...command }));
      toast.success(
        lt(command.action.endsWith('.publish') ? 'publishedNotice' : 'saved')
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['leave-management'] }),
        queryClient.invalidateQueries({ queryKey: ['leave'] }),
      ]);
    },
    onError: (error: Error) => toast.error(error.message),
  });
}
