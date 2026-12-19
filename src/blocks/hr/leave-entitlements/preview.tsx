import { useEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';

import { previewLeaveEntitlements } from '@/lib/hr-leave-entitlements-client';

import { et } from './common';
import { entitlementRepresentationCompatible } from './representation';
import {
  useEntitlementReadGuard,
  type EntitlementContext,
} from './use-entitlements';

export function useEntitlementPreview<T>(
  ctx: EntitlementContext,
  action: string,
  input: unknown
) {
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const key = JSON.stringify(input);
  const recheckAccess = useEntitlementReadGuard(ctx);
  const mutation = useMutation({
    onError: (error: Error) => recheckAccess(error),
    mutationFn: async () => {
      controller.current?.abort();
      controller.current = new AbortController();
      const captured = key;
      const result = await previewLeaveEntitlements<T>(
        ctx.companyId,
        action,
        JSON.parse(captured),
        controller.current.signal,
        ctx.format
      );
      if (
        !entitlementRepresentationCompatible(result, ctx.format === 'roster-v2')
      )
        throw Error(et('invalidResponse'));
      return { input: captured, result };
    },
  });
  return {
    ...mutation,
    current:
      !mutation.isPending && !mutation.error && mutation.data?.input === key
        ? mutation.data.result
        : undefined,
  };
}
