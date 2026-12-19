import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { useSession } from '@/core/auth/client';
import { apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';

import type { BankCommand, BankExportView } from './types';

interface CompanyBoot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}

export function useBankExports(session: ReturnType<typeof useSession>) {
  const userId =
    !session.isPending && !session.error ? session.data?.user.id : undefined;
  const sessionId = userId ? session.data?.session.id : undefined;
  const identityScope =
    userId && sessionId ? JSON.stringify([userId, sessionId]) : '';
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const qc = useQueryClient();
  const [companyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const pendingKeys = useRef(new Map<string, string>());
  const boot = useQuery({
    queryKey: ['bank-export-companies', identityScope, companyId],
    queryFn: ({ signal }) =>
      apiGet<CompanyBoot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal }
      ),
    enabled: !!identityScope,
    gcTime: 0,
    retry: false,
  });
  const selectedCompany = boot.data?.company?.id;
  const query = useQuery({
    queryKey: ['hr-bank-exports', identityScope, selectedCompany],
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: ({ signal }) =>
      apiGet<BankExportView>(
        '/api/hr/bank-exports?companyId=' +
          encodeURIComponent(selectedCompany!),
        { signal }
      ),
    enabled: !!selectedCompany && !!identityScope,
    gcTime: 0,
    retry: false,
  });
  const write = useMutation({
    mutationFn: (command: BankCommand) => {
      const fingerprint = JSON.stringify({
        companyId: selectedCompany,
        ...command,
      });
      let idempotencyKey = pendingKeys.current.get(fingerprint);
      if (!idempotencyKey) {
        idempotencyKey = crypto.randomUUID();
        pendingKeys.current.set(fingerprint, idempotencyKey);
      }
      return apiPost<{ id?: string; artifactId?: string }>(
        '/api/hr/bank-exports',
        { companyId: selectedCompany, ...command, idempotencyKey }
      );
    },
    onSuccess: async (_result, command) => {
      if (!live.current) return;
      pendingKeys.current.delete(
        JSON.stringify({ companyId: selectedCompany, ...command })
      );
      toast.success(m['hr.bankExport.saved']());
      await qc.invalidateQueries({ queryKey: ['hr-bank-exports'] });
      await qc.invalidateQueries({ queryKey: ['hr-workspace'] });
      if (command.action.startsWith('splitPlan.')) {
        await qc.invalidateQueries({ queryKey: ['hr-split-plans'] });
        await qc.invalidateQueries({ queryKey: ['hr-open-split-plans'] });
      }
    },
    onError: (error: Error) => {
      if (live.current) toast.error(error.message);
    },
  });
  const download = useMutation({
    mutationFn: async (artifactId: string) => {
      const file = await apiGet<{
        artifactId: string;
        fileName: string;
        mimeType: string;
        contentBase64: string;
        checksum: string;
      }>(
        '/api/hr/bank-exports?' +
          new URLSearchParams({ companyId: selectedCompany!, artifactId })
      );
      if (!live.current) return;
      const binary = atob(file.contentBase64);
      const bytes = Uint8Array.from(binary, (character) =>
        character.charCodeAt(0)
      );
      const url = URL.createObjectURL(
        new Blob([bytes], { type: file.mimeType })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = file.fileName;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    onError: (error: Error) => {
      if (live.current) toast.error(error.message);
    },
  });
  return {
    session,
    identityScope,
    boot,
    query,
    write,
    download,
    companyId: selectedCompany,
    changeCompany: setCompanyId,
    can: (permission: string) =>
      !!query.data?.permissions.includes('bankExport.' + permission),
    busy: write.isPending || download.isPending,
  };
}
