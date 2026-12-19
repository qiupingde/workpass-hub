import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

import { intlLocale } from '@/config/locale';
import { apiGet } from '@/lib/api-client';
import { displayNumberFormat } from '@/lib/display-intl';
import {
  hrEnum,
  hrFieldLabel,
  hrSystemText,
  hrTaskTitle,
} from '@/lib/hr-display';
import { getLocale } from '@/paraglide/runtime.js';

import { contractorSnapshotStatus } from './contractor-snapshot-status';
import { hours, money, parseDetails, stamp, t } from './helpers';
import { Badge } from './primitives';
import {
  salaryRecordCreationSource,
  salarySnapshotStatus,
} from './salary-snapshot-status';
import { Row, Source, Workspace } from './types';

type AdvanceApproval = {
  amountCents: number;
  currency: string;
  approvedBy: string;
  reviewerName: string | null;
  approvedAt: number;
  reason: string;
};
function AdvanceApprovalEvidence({
  companyId,
  advanceId,
  identityKey,
}: {
  companyId: string;
  advanceId: string;
  identityKey: string;
}) {
  const key = JSON.stringify([companyId, advanceId, identityKey]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    key: string;
    status: 'loading' | 'error' | 'ready';
    approval: AdvanceApproval | null;
  }>({ key: '', status: 'loading', approval: null });
  const current =
    state.key === key ? state : { status: 'loading' as const, approval: null };
  useEffect(() => {
    const controller = new AbortController();
    setState({ key, status: 'loading', approval: null });
    const query = new URLSearchParams({ companyId, advanceId });
    apiGet<{ approval: AdvanceApproval | null }>(
      `/api/hr/advance-approval?${query}`,
      { signal: controller.signal }
    )
      .then(({ approval }) => {
        if (!controller.signal.aborted)
          setState({ key, status: 'ready', approval });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ key, status: 'error', approval: null });
      });
    return () => controller.abort();
  }, [key, companyId, advanceId, attempt]);
  return (
    <section
      className="space-y-2 rounded-lg border p-4 text-sm"
      aria-live="polite"
    >
      <h3 className="font-semibold">{t('advanceApprovalHistory.title')}</h3>
      <p className="text-muted-foreground">
        {t('advanceApprovalHistory.note')}
      </p>
      {current.status === 'loading' ? (
        <p>{t('advanceApprovalHistory.loading')}</p>
      ) : current.status === 'error' ? (
        <p role="alert">
          {t('advanceApprovalHistory.error')}{' '}
          <button
            type="button"
            className="hr-action"
            onClick={() => setAttempt((n) => n + 1)}
          >
            {t('advanceApprovalHistory.retry')}
          </button>
        </p>
      ) : !current.approval ? (
        <p>{t('advanceApprovalHistory.none')}</p>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt>{t('advanceApprovalHistory.reviewer')}</dt>
            <dd>
              {current.approval.reviewerName || current.approval.approvedBy}
            </dd>
          </div>
          <div>
            <dt>{t('advanceApprovalHistory.time')}</dt>
            <dd>{stamp(current.approval.approvedAt)}</dd>
          </div>
          <div>
            <dt>{t('advanceApprovalHistory.amount')}</dt>
            <dd>
              {current.approval.currency}{' '}
              {displayNumberFormat(intlLocale(getLocale()), {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }).format(current.approval.amountCents / 100)}
            </dd>
          </div>
          <div>
            <dt>{t('advanceApprovalHistory.reason')}</dt>
            <dd className="break-words">{current.approval.reason}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function SalaryCreationEvidence({
  companyId,
  personId,
  recordId,
  identityKey,
}: {
  companyId: string;
  personId: string;
  recordId: string;
  identityKey: string;
}) {
  const key = JSON.stringify([companyId, personId, recordId, identityKey]);
  const [state, setState] = useState<{
    key: string;
    source: ReturnType<typeof salaryRecordCreationSource>;
  }>({ key: '', source: null });
  const source = state.key === key ? state.source : null;
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({
      section: 'audit',
      companyId,
      personId,
    });
    apiGet<{ auditLogs: Parameters<typeof salaryRecordCreationSource>[0] }>(
      `/api/hr/workspace?${query}`,
      { signal: controller.signal }
    )
      .then((result) => {
        if (!controller.signal.aborted)
          setState({
            key,
            source: salaryRecordCreationSource(result.auditLogs, recordId),
          });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ key, source: null });
      });
    return () => controller.abort();
  }, [companyId, personId, recordId, key]);
  return (
    <p className="text-muted-foreground mt-2">
      {source ? (
        <>
          {t('salarySnapshot.source.' + source.source)} ·{' '}
          {stamp(source.recordedAt)}
        </>
      ) : (
        t('salarySnapshot.source.unknown')
      )}
    </p>
  );
}

export function SourceDetail({
  row,
  type,
  personName,
  memberName,
  siteName,
  application,
  companyId,
  identityKey,
  canViewAdvanceApproval = false,
}: {
  row: Row;
  type: string;
  personName: (id: string) => string;
  memberName: (id: string | null) => string;
  siteName: (id: string) => string;
  application?: { snapshotJson: string | null; status: string } | null;
  companyId?: string;
  identityKey?: string;
  canViewAdvanceApproval?: boolean;
}) {
  const hidden = new Set([
    'id',
    'companyId',
    'version',
    'updatedAt',
    'createdBy',
    'detailsJson',
    'snapshotJson',
    'linesJson',
    'storageKey',
    'sha256',
    'supersedesId',
    'fingerprint',
    'requestKey',
    'onboardingDraftId',
    'onboardingProfileField',
    'cashEvidenceStatus',
  ]);
  const entries = Object.entries(row).filter(
    ([k, v]) => !hidden.has(k) && v !== null && v !== '' && v !== undefined
  );
  const renderValue = (k: string, v: unknown): ReactNode => {
    // These fields are entered by HR; matching a system phrase does not make
    // them translated system text.
    if (
      type === 'record' &&
      row.kind === 'work_history' &&
      ['title', 'issuer', 'reference', 'notes'].includes(k)
    )
      return String(v);
    if (type === 'task' && k === 'title')
      return hrTaskTitle({
        title: row.title,
        onboardingDraftId: row.onboardingDraftId,
        onboardingProfileField: row.onboardingProfileField,
      });
    if (k === 'personId') return personName(String(v));
    if (k === 'siteId') return siteName(String(v));
    if (
      k.endsWith('UserId') ||
      [
        'submittedBy',
        'reviewedBy',
        'reversedBy',
        'capturedBy',
        'updatedBy',
        'createdBy',
      ].includes(k)
    )
      return memberName(String(v));
    if (k.endsWith('Cents')) return money(Number(v));
    if (k.endsWith('Minutes')) return hours(Number(v)) + ' ' + t('hourUnit');
    if (k === 'status') return <Badge value={String(v)} />;
    if (
      [
        'createdAt',
        'submittedAt',
        'reviewedAt',
        'reversedAt',
        'capturedAt',
        'recordedAt',
        'committedAt',
      ].includes(k)
    )
      return stamp(Number(v));
    if (k === 'kind')
      return t(
        (type === 'record'
          ? 'record.'
          : type === 'payment'
            ? 'payment.'
            : 'document.') + v
      );
    if (k === 'sourceType') return t('source.' + v);
    if (['type', 'origin', 'method', 'source', 'gender', 'review'].includes(k))
      return hrEnum(v, ['status', 'line']);
    if (k === 'role') return hrEnum(v, ['role']);
    if (typeof v === 'boolean') return t(v ? 'yes' : 'no');
    return hrSystemText(v);
  };
  const details =
    typeof row.detailsJson === 'string' ? parseDetails(row.detailsJson) : {};
  let lines: { label: string; type: string; amountCents: number }[] = [];
  try {
    lines = JSON.parse(String(row.linesJson || '[]'));
  } catch {}
  return (
    <>
      {type === 'advance' && row.cashEvidenceStatus === 'review_required' && (
        <p
          role="alert"
          className="text-destructive rounded-lg border p-3 text-sm"
        >
          {t('advanceCashReview')}
        </p>
      )}
      {type === 'advance' &&
        canViewAdvanceApproval &&
        companyId &&
        identityKey &&
        row.id && (
          <AdvanceApprovalEvidence
            companyId={companyId}
            advanceId={String(row.id)}
            identityKey={identityKey}
          />
        )}
      {type === 'record' && row.kind === 'salary_terms' && (
        <div className="rounded-lg border p-4 text-sm">
          <p>
            {t(
              'salarySnapshot.' +
                salarySnapshotStatus(
                  application?.snapshotJson,
                  String(row.id),
                  application?.status
                )
            )}
          </p>
          {companyId && row.personId && identityKey ? (
            <SalaryCreationEvidence
              companyId={companyId}
              personId={String(row.personId)}
              recordId={String(row.id)}
              identityKey={identityKey}
            />
          ) : (
            <p>{t('salarySnapshot.source.unknown')}</p>
          )}
        </div>
      )}
      <dl className="bg-background grid gap-x-6 gap-y-4 rounded-lg border p-4 sm:grid-cols-2">
        {entries.map(([k, v]) => (
          <div
            key={k}
            className={
              ['notes', 'reason', 'ruleReviewNote', 'reviewReason'].includes(k)
                ? 'sm:col-span-2'
                : ''
            }
          >
            <dt className="text-muted-foreground mb-1 text-xs">
              {type === 'record' &&
              row.kind === 'work_history' &&
              k === 'issuer'
                ? t('field.employerName')
                : type === 'record' &&
                    row.kind === 'work_history' &&
                    k === 'title'
                  ? t('field.jobTitle')
                  : hrFieldLabel(k)}
            </dt>
            <dd className="text-sm break-words">{renderValue(k, v)}</dd>
          </div>
        ))}
      </dl>
      {type === 'application' && !!row.snapshotJson && (
        <div className="text-muted-foreground space-y-1 text-xs">
          <p>
            {t(
              'mainContractorSnapshot.' +
                contractorSnapshotStatus(
                  String(row.snapshotJson),
                  row.mainContractor
                )
            )}
          </p>
          <p>
            {t(
              'arrivalSnapshot.' +
                contractorSnapshotStatus(
                  String(row.snapshotJson),
                  row.arrivalOn,
                  'arrivalOn'
                )
            )}
          </p>
        </div>
      )}
      {Object.values(details).some(Boolean) && (
        <dl className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
          {Object.entries(details)
            .filter(([, v]) => v !== '' && v != null && typeof v !== 'object')
            .map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted-foreground mb-1 text-xs">
                  {hrFieldLabel(k)}
                </dt>
                <dd className="text-sm">{renderValue(k, v)}</dd>
              </div>
            ))}
        </dl>
      )}
      {lines.length > 0 && (
        <div className="rounded-lg border p-4">
          <h3 className="mb-3 text-sm font-medium">{t('payrollLines')}</h3>
          {lines.map((line, i) => (
            <div className="flex justify-between border-t py-2 text-sm" key={i}>
              <span>
                {line.label}{' '}
                <span className="text-muted-foreground ml-2 text-xs">
                  {t('line.' + line.type)}
                </span>
              </span>
              <span>{money(line.amountCents)}</span>
            </div>
          ))}
        </div>
      )}
      {row.snapshotJson && (
        <details className="rounded-lg border p-4">
          <summary className="cursor-pointer text-sm font-medium">
            {t('submissionSnapshot')}
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            {t('snapshotHelp')}
          </p>
          <Snapshot data={parseDetails(String(row.snapshotJson))} />
        </details>
      )}
    </>
  );
}

export function snapshotValue(k: string, v: unknown): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return t(v ? 'yes' : 'no');
  if (k.endsWith('Cents') && typeof v === 'number') return money(v);
  if (k.endsWith('Minutes') && typeof v === 'number')
    return hours(v) + ' ' + t('hourUnit');
  if (k.endsWith('At') && typeof v === 'number') return stamp(v);
  if (
    [
      'status',
      'origin',
      'source',
      'method',
      'gender',
      'review',
      'type',
    ].includes(k)
  )
    return hrEnum(v, ['status', 'line']);
  if (k === 'kind')
    return hrEnum(v, ['record', 'document', 'payment', 'status']);
  if (k === 'role') return hrEnum(v, ['role']);
  if (k === 'step') return hrEnum(v, ['onboarding.step']);
  if (k === 'key') return hrFieldLabel(String(v));
  return hrSystemText(v);
}

export function Snapshot({ data }: { data: Record<string, unknown> }) {
  return (
    <dl className="mt-4 space-y-2">
      {Object.entries(data)
        .filter(
          ([k]) =>
            !['companyId', 'createdBy', 'id', 'version', 'updatedAt'].includes(
              k
            )
        )
        .map(([k, v]) =>
          typeof v === 'object' && v !== null ? (
            <div key={k}>
              <dt className="text-xs font-semibold">{hrFieldLabel(k)}</dt>
              <dd className="border-l pl-3">
                <Snapshot data={v as Record<string, unknown>} />
              </dd>
            </div>
          ) : (
            <div
              key={k}
              className="flex flex-wrap justify-between gap-2 text-xs"
            >
              <dt className="text-muted-foreground">{hrFieldLabel(k)}</dt>
              <dd>{snapshotValue(k, v)}</dd>
            </div>
          )
        )}
    </dl>
  );
}

export function LinkedRecords({
  source,
  w,
  onSource,
}: {
  source: Source;
  w: Workspace;
  onSource: (s: Source) => void;
}) {
  const related: {
    id: string;
    type: string;
    label: string;
    amount?: number;
  }[] = [];
  if (source.type === 'advance' || source.type === 'payroll') {
    w.allocations
      .filter((a) =>
        source.type === 'advance'
          ? a.advanceId === source.id
          : a.payrollId === source.id
      )
      .forEach((a) =>
        related.push({
          id: a.id,
          type: 'allocation',
          label: t('allocations') + ' · ' + t('status.' + a.status),
          amount: a.amountCents,
        })
      );
    w.payments
      .filter((p) =>
        source.type === 'advance'
          ? p.advanceId === source.id
          : p.payrollId === source.id
      )
      .forEach((p) =>
        related.push({
          id: p.id,
          type: 'payment',
          label: p.paidOn + ' · ' + t('payment.' + p.kind),
          amount: p.amountCents,
        })
      );
  }
  if (source.type === 'allocation') {
    const a = w.allocations.find((a) => a.id === source.id);
    if (a) {
      related.push(
        {
          id: a.advanceId,
          type: 'advance',
          label:
            t('advances') +
            ' · ' +
            (w.advances.find((x) => x.id === a.advanceId)?.reason ?? ''),
        },
        {
          id: a.payrollId,
          type: 'payroll',
          label:
            t('payrolls') +
            ' · ' +
            (w.payrolls.find((x) => x.id === a.payrollId)?.period ?? ''),
        }
      );
    }
  }
  if (source.type === 'payment') {
    const p = w.payments.find((p) => p.id === source.id);
    if (p?.advanceId)
      related.push({ id: p.advanceId, type: 'advance', label: t('advances') });
    if (p?.payrollId)
      related.push({ id: p.payrollId, type: 'payroll', label: t('payrolls') });
    if (p?.reversesPaymentId)
      related.push({
        id: p.reversesPaymentId,
        type: 'payment',
        label: t('originalPayment'),
      });
  }
  if (source.type === 'application') {
    w.tasks
      .filter((r) => r.applicationId === source.id)
      .forEach((r) =>
        related.push({ id: r.id, type: 'task', label: hrTaskTitle(r) })
      );
    w.documents
      .filter((r) => r.applicationId === source.id)
      .forEach((r) =>
        related.push({ id: r.id, type: 'document', label: r.filename })
      );
  }
  if (source.type === 'document') {
    const d = w.documents.find((d) => d.id === source.id);
    if (d?.supersedesId)
      related.push({
        type: 'document',
        id: d.supersedesId,
        label: t('previousVersion'),
      });
    w.documents
      .filter((d) => d.supersedesId === source.id)
      .forEach((d) =>
        related.push({
          type: 'document',
          id: d.id,
          label: t('nextVersion') + ' · ' + d.filename,
        })
      );
  }
  w.documents
    .filter((d) => d.sourceType === source.type && d.sourceId === source.id)
    .forEach((d) =>
      related.push({ id: d.id, type: 'document', label: d.filename })
    );
  if (!related.length) return null;
  return (
    <div className="rounded-lg border p-4">
      <h3 className="mb-2 text-sm font-medium">{t('linkedRecords')}</h3>
      {related.map((r, i) => (
        <button
          key={r.type + r.id + i}
          onClick={() => onSource({ type: r.type, id: r.id })}
          className="flex w-full items-center justify-between gap-3 border-t py-3 text-left text-sm"
        >
          <span className="hr-action">{r.label}</span>
          <span className="ml-auto">
            {r.amount !== undefined && money(r.amount)}
          </span>
          <ChevronRight className="text-muted-foreground size-4" />
        </button>
      ))}
    </div>
  );
}
