import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { apiGet } from '@/lib/api-client';

const loginCompanySchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().min(1),
    publicCode: z.string().min(1).max(100),
  })
  .strict();

const bindingSchema = z.discriminatedUnion('bound', [
  z.object({ bound: z.literal(false), company: z.null() }).strict(),
  z
    .object({ bound: z.literal(true), company: loginCompanySchema.nullable() })
    .strict(),
]);

export interface DomainLoginCompany {
  id: string;
  name: string;
  code: string;
}

/** Resolve only the current browser origin. Never follows a company-supplied URL,
 * writes a remembered company, or replaces selection on the central entry.
 * A loading/error state must block sign-in; it is not an unbound central entry.
 */
export function useDomainLoginBinding() {
  const query = useQuery({
    queryKey: [
      'hr-domain-login-binding',
      typeof window === 'undefined' ? 'ssr' : window.location.origin,
    ],
    queryFn: async () =>
      bindingSchema.parse(await apiGet<unknown>('/api/hr/login-domain')),
    enabled: typeof window !== 'undefined',
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const pending = query.isPending || query.isFetching;
  const bound = query.data?.bound === true;
  const company: DomainLoginCompany | null =
    bound && query.data?.company
      ? {
          id: query.data.company.id,
          name: query.data.company.name,
          code: query.data.company.publicCode,
        }
      : null;
  const error = query.error;
  return {
    pending,
    bound,
    company,
    error,
    locked: pending || !!error || bound,
    canSearch: !pending && !error && query.isSuccess && !bound,
    canSubmit: !pending && !error && query.isSuccess && (!bound || !!company),
    retry: query.refetch,
  };
}
