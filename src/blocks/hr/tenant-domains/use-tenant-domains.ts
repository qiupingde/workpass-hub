import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import type { DomainAudit, TenantDomain } from '@/config/hr/tenant-domains';
import { apiGet, apiPost } from '@/lib/api-client';

import { domainMessage as t } from './messages';

interface CompanyBoot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
  permissions: string[];
}

export type DomainCommand =
  | { action: 'add'; hostname: string }
  | {
      action: 'rotate' | 'verify' | 'enable' | 'disable' | 'remove';
      id: string;
      version: number;
    };

export function useTenantDomains() {
  const session = useSession();
  const qc = useQueryClient();
  const [requestedCompanyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const boot = useQuery({
    queryKey: [
      'tenant-domain-companies',
      session.data?.user.id,
      requestedCompanyId,
    ],
    queryFn: () =>
      apiGet<CompanyBoot>(
        '/api/hr/mobile' +
          (requestedCompanyId
            ? '?companyId=' + encodeURIComponent(requestedCompanyId)
            : '')
      ),
    enabled: !!session.data?.user,
  });
  const companyId = boot.data?.company?.id;
  const canManage = !!boot.data?.permissions.includes('company.domains.manage');
  const query = useQuery({
    queryKey: ['hr-tenant-domains', session.data?.user.id, companyId],
    queryFn: () =>
      apiGet<{ items: TenantDomain[]; audit: DomainAudit[] }>(
        '/api/hr/tenant-domains?companyId=' + encodeURIComponent(companyId!)
      ),
    enabled: !!session.data?.user && !!companyId && canManage,
  });
  const write = useMutation({
    mutationFn: (command: DomainCommand) =>
      apiPost<TenantDomain | { removed: true; id: string }>(
        '/api/hr/tenant-domains',
        { companyId, ...command }
      ),
    onSuccess: async (result, command) => {
      if (
        command.action === 'verify' &&
        'lastVerificationError' in result &&
        result.lastVerificationError
      )
        toast.error(t('verification.' + result.lastVerificationError));
      else
        toast.success(
          t(command.action === 'verify' ? 'verificationSuccess' : 'saved')
        );
      await qc.invalidateQueries({ queryKey: ['hr-tenant-domains'] });
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      // DNS failures and version conflicts can still add audit entries or invalidate the challenge.
      await qc.invalidateQueries({ queryKey: ['hr-tenant-domains'] });
      await qc.invalidateQueries({ queryKey: ['tenant-domain-companies'] });
    },
  });
  return {
    session,
    boot,
    query,
    companyId,
    canManage,
    changeCompany: setCompanyId,
    write,
    busy: write.isPending,
  };
}
