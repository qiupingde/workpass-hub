import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiGet, apiUpload } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { at } from '../attendance-workspace/common';
import { Empty, ErrorNotice, lt } from './common';
import {
  clearProof,
  proofFingerprint,
  proofJournalKey,
  readProof,
  saveProof,
  type ProofRecord,
} from './proof-journal';
import {
  medicalMetadataConfirmed,
  medicalWarningKey,
  readMedicalWarning,
  uploadRecovery,
  validProofReceipt,
  writeMedicalWarning,
} from './upload-recovery';

type Evidence = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: number;
  medical?: {
    certificateDate?: string;
    certificateDays?: number;
    clinic?: string;
  } | null;
};
export function MedicalEvidence({
  companyId,
  userId,
  requestId,
  canUpload,
  rule,
  timezone,
}: {
  companyId: string;
  userId: string;
  requestId: string;
  canUpload: boolean;
  rule?: { requiredBeforeFinalApproval: boolean; dueOn?: string };
  timezone?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [certificateDate, setCertificateDate] = useState('');
  const [certificateDays, setCertificateDays] = useState('');
  const [clinic, setClinic] = useState('');
  const [checkedAfterFailure, setCheckedAfterFailure] = useState(false);
  const [metadataUnconfirmed, setMetadataUnconfirmed] = useState(false);
  const [pendingProof, setPendingProof] = useState<ProofRecord | null>(null);
  const [restoredProof, setRestoredProof] = useState(false);
  const [journalReady, setJournalReady] = useState(false);
  const [journalUnavailable, setJournalUnavailable] = useState(false);
  const warningKey = medicalWarningKey(userId, companyId, requestId);
  const journalKey = proofJournalKey(userId, companyId, requestId);
  useEffect(() => {
    try {
      setMetadataUnconfirmed(
        readMedicalWarning(window.sessionStorage, warningKey)
      );
    } catch {
      setMetadataUnconfirmed(false);
    }
  }, [warningKey]);
  useEffect(() => {
    try {
      const record = readProof(window.sessionStorage, journalKey);
      setPendingProof(record);
      setRestoredProof(!!record);
    } catch {
      setJournalUnavailable(true);
    } finally {
      setJournalReady(true);
    }
  }, [journalKey]);
  const uploadId = useRef('');
  const input = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const key = ['leave-medical-evidence', userId, companyId, requestId];
  const list = useQuery({
    queryKey: key,
    enabled: expanded,
    gcTime: 0,
    staleTime: 0,
    queryFn: () =>
      apiGet<Evidence[]>(
        '/api/hr/leave-attachments?' +
          new URLSearchParams({ companyId, requestId })
      ),
  });
  const now = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const upload = useMutation({
    onMutate: () => setCheckedAfterFailure(false),
    mutationFn: async () => {
      if (!file) throw new Error(at('chooseFile'));
      const fingerprint = await proofFingerprint(file, {
        date: certificateDate,
        days: certificateDays,
        clinic,
      });
      const existing = pendingProof;
      if (existing && existing.fingerprint !== fingerprint)
        throw new Error(lt('proofRetryMismatch'));
      const record = existing ?? { id: crypto.randomUUID(), fingerprint };
      try {
        saveProof(window.sessionStorage, journalKey, record);
      } catch {
        setJournalUnavailable(true);
        throw new Error(lt('proofRecoveryUnavailable'));
      }
      setPendingProof(record);
      setRestoredProof(false);
      uploadId.current = record.id;
      const form = new FormData();
      form.set('companyId', companyId);
      form.set('requestId', requestId);
      form.set('clientUploadId', uploadId.current);
      form.set('file', file);
      if (certificateDate) form.set('certificateDate', certificateDate);
      if (certificateDays) form.set('certificateDays', certificateDays);
      if (clinic.trim()) form.set('clinic', clinic.trim());
      const result = await apiUpload<unknown>(
        '/api/hr/leave-attachments',
        form
      );
      if (!validProofReceipt(result, requestId, file))
        throw new Error(lt('proofUploadUncertain'));
      return result as Evidence;
    },
    onSuccess: async (result) => {
      try {
        const record = readProof(window.sessionStorage, journalKey);
        if (!record || record.id !== uploadId.current)
          throw new Error('Retry record changed');
        clearProof(window.sessionStorage, journalKey, record);
        setPendingProof(null);
      } catch {
        setJournalUnavailable(true);
        return;
      }
      if (
        !medicalMetadataConfirmed(
          { date: certificateDate, days: certificateDays, clinic },
          result.medical
        )
      ) {
        setMetadataUnconfirmed(true);
        try {
          writeMedicalWarning(window.sessionStorage, warningKey, true);
        } catch {
          // The in-page warning remains visible if storage access is blocked.
        }
      }
      setFile(null);
      setCertificateDate('');
      setCertificateDays('');
      setClinic('');
      uploadId.current = '';
      if (input.current) input.current.value = '';
      await Promise.allSettled([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({ queryKey: ['leave'] }),
        client.invalidateQueries({ queryKey: ['hr-mobile-inbox'] }),
      ]);
    },
  });
  const recovery = uploadRecovery({
    pending: upload.isPending,
    uncertain: upload.isError || restoredProof,
    refreshing: list.isFetching,
    checked: checkedAfterFailure,
    hasFile: !!file,
    canUpload,
    count: list.data?.length ?? 0,
  });
  return (
    <details
      onToggle={(e) => setExpanded(e.currentTarget.open)}
      className="space-y-3"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {at('attachments')}
        {metadataUnconfirmed && !expanded && (
          <span className="text-destructive ml-2">
            {lt('proofMetadataUnconfirmed')}
          </span>
        )}
        {(restoredProof || journalUnavailable) && !expanded && (
          <span className="text-destructive ml-2">
            {lt(
              journalUnavailable
                ? 'proofRecoveryUnavailable'
                : 'proofUploadUncertain'
            )}
          </span>
        )}
      </summary>
      <p className="text-muted-foreground text-sm">{at('attachmentHelp')}</p>
      {journalUnavailable && (
        <p role="alert" className="text-destructive text-sm">
          {lt('proofRecoveryUnavailable')}
        </p>
      )}
      {metadataUnconfirmed && (
        <div role="status" className="text-destructive space-y-2 text-sm">
          <p>{lt('proofMetadataUnconfirmed')}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setMetadataUnconfirmed(false);
              try {
                writeMedicalWarning(window.sessionStorage, warningKey, false);
              } catch {
                /* Storage is unavailable. */
              }
            }}
          >
            {at('close')}
          </Button>
        </div>
      )}
      {rule?.requiredBeforeFinalApproval &&
        list.data &&
        list.data.length === 0 && (
          <p role="status" className="text-sm">
            {rule.dueOn && rule.dueOn < now
              ? lt('proofOverdue')
              : lt('proofMissing')}
          </p>
        )}
      <ErrorNotice
        error={list.error || upload.error || (invalid ? at('invalidFile') : '')}
      />
      {list.isFetching ? (
        <p role="status">{at('uploading')}</p>
      ) : !list.error && list.data?.length ? (
        <ul className="space-y-2">
          {list.data.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <span className="text-sm break-all">
                {item.filename} · {(item.size / 1024).toFixed(1)} KB
                {item.medical && (
                  <span className="mt-1 block">
                    {item.medical.certificateDate && (
                      <>
                        {lt('certificateDate')}: {item.medical.certificateDate}{' '}
                        ·{' '}
                      </>
                    )}
                    {item.medical.certificateDays && (
                      <>
                        {lt('certificateDays')}: {item.medical.certificateDays}{' '}
                        ·{' '}
                      </>
                    )}
                    {item.medical.clinic && (
                      <>
                        {lt('certificateClinic')}: {item.medical.clinic}
                      </>
                    )}
                  </span>
                )}
              </span>
              <a
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
                href={
                  '/api/hr/leave-attachments?' +
                  new URLSearchParams({ companyId, id: item.id })
                }
                download
              >
                {at('download')}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        !list.error && <Empty>{at('noAttachments')}</Empty>
      )}
      {(upload.isError || restoredProof) && (
        <div className="space-y-2">
          <p role="status" className="text-destructive text-sm">
            {lt('proofUploadUncertain')}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={upload.isPending || list.isFetching}
            onClick={async () => {
              setCheckedAfterFailure(false);
              const result = await list.refetch();
              if (result.isSuccess && !result.error)
                setCheckedAfterFailure(true);
            }}
          >
            {lt('proofUploadRefresh')}
          </Button>{' '}
          {recovery.canDiscard && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                try {
                  if (pendingProof)
                    clearProof(window.sessionStorage, journalKey, pendingProof);
                } catch {
                  setJournalUnavailable(true);
                  return;
                }
                setPendingProof(null);
                setRestoredProof(false);
                upload.reset();
                uploadId.current = '';
                setFile(null);
                setCheckedAfterFailure(false);
                if (input.current) input.current.value = '';
              }}
            >
              {lt('proofUploadClear')}
            </Button>
          )}
        </div>
      )}
      {journalReady && !journalUnavailable && recovery.showForm && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="text-sm">{at('attachEvidence')}</span>
            <Input
              ref={input}
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              disabled={
                upload.isPending || (recovery.lockFields && !restoredProof)
              }
              onChange={(event) => {
                const next = event.target.files?.[0] ?? null;
                upload.reset();
                if (!restoredProof) uploadId.current = '';
                const bad =
                  !!next &&
                  (!['application/pdf', 'image/png', 'image/jpeg'].includes(
                    next.type
                  ) ||
                    next.size === 0 ||
                    next.size > 3 * 1024 * 1024);
                setInvalid(bad);
                setFile(bad ? null : next);
              }}
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm">{lt('certificateDate')}</span>
            <Input
              type="date"
              value={certificateDate}
              disabled={
                upload.isPending || (recovery.lockFields && !restoredProof)
              }
              onChange={(e) => {
                setCertificateDate(e.target.value);
                uploadId.current = '';
              }}
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm">{lt('certificateDays')}</span>
            <Input
              type="number"
              min="1"
              max="365"
              step="1"
              value={certificateDays}
              disabled={
                upload.isPending || (recovery.lockFields && !restoredProof)
              }
              onChange={(e) => {
                setCertificateDays(e.target.value);
                uploadId.current = '';
              }}
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm">{lt('certificateClinic')}</span>
            <Input
              maxLength={180}
              value={clinic}
              disabled={
                upload.isPending || (recovery.lockFields && !restoredProof)
              }
              onChange={(e) => {
                setClinic(e.target.value);
                uploadId.current = '';
              }}
            />
          </label>
          <p className="text-muted-foreground w-full text-xs">
            {lt('certificateManualHelp')}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={!recovery.canRetry}
            onClick={() => upload.mutate()}
          >
            {at(upload.isPending ? 'uploading' : 'upload')}
          </Button>
        </div>
      )}
    </details>
  );
}
