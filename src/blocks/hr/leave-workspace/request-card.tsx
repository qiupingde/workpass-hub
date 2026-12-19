import { useState, type ReactNode } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { ManagedLeaveListFields } from '@/config/hr/leave-management';
import { configuredText } from '@/lib/hr-config-text';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { ht } from '../holiday-observances/common';
import { LeaveDayExplanations } from '../holiday-observances/day-explanation';
import { et, FundingSummary } from '../leave-entitlements/common';
import { t } from '../workspace/helpers';
import { ApprovalHelp } from './approval-help';
import { ApprovalStages } from './approval-stages';
import { fixedLeaveCapabilities, type LeaveCapabilities } from './capabilities';
import { ErrorNotice, lt, Minutes, panelClass } from './common';
import { MedicalEvidence } from './medical-evidence';
import { ReassignmentOwnerHistory } from './reassignment-owner-history';
import { RosterPreviewDetails } from './roster-display';
import { rosterDisplay } from './roster-display-model';

export interface LeaveRow extends ManagedLeaveListFields {
  id: string;
  personId: string;
  personName: string;
  leaveType: string;
  startOn: string;
  endOn: string;
  reason: string;
  status: string;
  reviewReason: string | null;
  version: number;
  createdAt: number;
  canCancel: boolean;
  canReview: boolean;
}
export type LeaveWrite = {
  action: 'submit' | 'review' | 'cancel';
  data: Record<string, unknown>;
  format?: 'roster-v2';
};

export function RequestCard({
  row,
  capability = fixedLeaveCapabilities,
  busy,
  submit,
  footer,
  companyId,
  companyTimezone,
  userId,
  isOwner,
  canPreparePayrollCorrection = false,
  refreshing = false,
  onRefresh,
}: {
  row: LeaveRow;
  capability?: LeaveCapabilities;
  busy: boolean;
  submit: (command: LeaveWrite) => void;
  footer?: ReactNode;
  companyId?: string;
  companyTimezone?: string;
  userId?: string;
  isOwner?: boolean;
  canPreparePayrollCorrection?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const [reasonState, setReason] = useState({
    version: row.version,
    value: '',
  });
  const [cancelTarget, setCancelTarget] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const reason = reasonState.version === row.version ? reasonState.value : '';
  const roster =
    row.calculationMode === 'roster'
      ? rosterDisplay(row, capability, 'roster', row.policyId || '')
      : null;
  return (
    <article className={panelClass}>
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{row.personName}</strong>
        <span className="rounded-full border px-2 py-0.5 text-sm">
          {t('leave.status.' + row.status)}
        </span>
      </div>
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {row.policyName
            ? configuredText(
                row.policyName,
                row.policyNameTranslations,
                getLocale()
              )
            : t('leave.type.' + row.leaveType)}{' '}
          · {row.startOn} → {row.endOn}
        </p>
        {row.durationMinutes !== undefined && (
          <p>
            <Minutes value={row.durationMinutes} />
            {row.unit && <> · {lt('unit.' + row.unit)}</>}
          </p>
        )}
        {row.managed && !row.snapshotIssue && (
          <p className="text-muted-foreground">
            {lt('policy')} v{row.policyRevision} · {lt('workflow')} v
            {row.workflowRevision}
          </p>
        )}
        {!!row.stepCount && (
          <p>
            {lt('currentStep')}: {row.currentStep} / {row.stepCount}
          </p>
        )}
      </div>
      <p className="text-muted-foreground text-sm whitespace-pre-wrap">
        {row.reason}
      </p>
      {row.snapshotIssue && (
        <ErrorNotice error={m['hr.api.text.473e10aa1e96b569']()} />
      )}
      {roster && <RosterPreviewDetails value={roster} />}
      {row.status === 'pending' &&
        row.leaveType === 'unpaid' &&
        row.managed &&
        !isOwner &&
        companyId && (
          <p className="text-muted-foreground text-xs">
            {t('payrollAdjustments.leaveSourceRequestId')}:{' '}
            <code className="select-all">{row.id}</code>{' '}
            {canPreparePayrollCorrection && (
              <Link
                className="underline"
                href={
                  '/hr-payroll-adjustments?companyId=' +
                  encodeURIComponent(companyId) +
                  '&leaveRequestId=' +
                  encodeURIComponent(row.id)
                }
              >
                {t('payrollAdjustments.leaveSourceTitle')}
              </Link>
            )}
          </p>
        )}
      {row.medicalEvidence?.requiredBeforeFinalApproval && (
        <p className="text-sm">
          {lt('proofRequired')}
          {row.medicalEvidence.dueOn && (
            <>
              {' '}
              · {lt('proofDueOn')}: {row.medicalEvidence.dueOn}
            </>
          )}
        </p>
      )}
      {row.medicalEvidenceStatus && (
        <p role="status" className="text-sm">
          {lt(
            row.medicalEvidenceStatus === 'received'
              ? 'proofReceived'
              : row.medicalEvidenceStatus === 'overdue'
                ? 'proofOverdue'
                : 'proofMissing'
          )}
        </p>
      )}
      {row.reviewReason && (
        <p className="text-sm">
          {t('leave.reviewReason')}: {row.reviewReason}
        </p>
      )}
      {companyId &&
        userId &&
        !row.snapshotIssue &&
        row.leaveType === 'sick' &&
        (isOwner || row.canReview || row.status !== 'pending') && (
          <MedicalEvidence
            key={`${userId}:${companyId}:${row.id}`}
            companyId={companyId}
            userId={userId}
            requestId={row.id}
            canUpload={
              !!isOwner && ['pending', 'approved'].includes(row.status)
            }
            rule={row.medicalEvidence}
            timezone={companyTimezone}
          />
        )}
      {!!row.stages?.length && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium">
            {lt('history')}
          </summary>
          <ApprovalStages
            stages={row.stages}
            workflowMatch={row.workflowMatch}
            workflowName={row.workflowName}
            workflowNameTranslations={row.workflowNameTranslations}
            history
          />
        </details>
      )}
      {isOwner &&
        row.managed &&
        row.status === 'pending' &&
        !row.snapshotIssue &&
        (companyId && userId && onRefresh ? (
          <ApprovalHelp
            key={`${companyId}:${userId}:${row.id}:${row.version}`}
            companyId={companyId}
            userId={userId}
            requestId={row.id}
            version={row.version}
            refreshing={refreshing}
            onRefresh={onRefresh}
          />
        ) : (
          <details className="space-y-2 text-sm">
            <summary className="cursor-pointer font-medium">
              {lt('workflow.approvalHelp')}
            </summary>
            <p className="text-muted-foreground">
              {lt('workflow.reviewerChanges')}
            </p>
          </details>
        ))}
      {isOwner && companyId && userId && !row.snapshotIssue && row.managed && (
        <ReassignmentOwnerHistory
          key={`${userId}:${companyId}:${row.id}`}
          companyId={companyId}
          userId={userId}
          requestId={row.id}
        />
      )}
      {row.managed && companyId && (
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm font-medium">
            {ht('savedDays')}
          </summary>
          <LeaveDayExplanations
            days={row.dayExplanations}
            companyId={companyId}
            saved
          />
        </details>
      )}
      {row.funding && (
        <FundingSummary
          funding={row.funding}
          companyId={companyId || ''}
          history
        />
      )}
      {!row.snapshotIssue && companyId && row.canRequestRevocation && (
        <Link
          className={buttonVariants({ variant: 'outline' })}
          href={
            '/hr-leave-entitlements?' +
            new URLSearchParams({ companyId, requestId: row.id })
          }
        >
          {et('requestRevocation')}
        </Link>
      )}
      {!row.snapshotIssue && companyId && row.revocation?.canOpen && (
        <Link
          className={buttonVariants({ variant: 'outline' })}
          href={
            '/hr-leave-entitlements?' +
            new URLSearchParams({ companyId, revocationId: row.revocation.id })
          }
        >
          {et('openRevocation')} · {et('status.' + row.revocation.status)}
        </Link>
      )}
      {!row.snapshotIssue &&
        row.canReview &&
        (row.calculationMode !== 'roster' ||
          (!!roster && capability.roster.review)) && (
          <div className="space-y-3">
            <Textarea
              aria-label={t('leave.reviewReason')}
              placeholder={t('leave.reviewReason')}
              value={reason}
              onChange={(event) =>
                setReason({ version: row.version, value: event.target.value })
              }
              maxLength={1000}
              disabled={busy}
            />
            <div className="flex flex-wrap gap-2">
              {(['approved', 'rejected'] as const).map((decision) => (
                <Button
                  key={decision}
                  variant={decision === 'approved' ? 'default' : 'outline'}
                  disabled={busy || !reason.trim()}
                  onClick={() =>
                    submit({
                      action: 'review',
                      ...(roster ? { format: 'roster-v2' as const } : {}),
                      data: {
                        id: row.id,
                        version: row.version,
                        decision,
                        reason: reason.trim(),
                      },
                    })
                  }
                >
                  {t('leave.' + decision)}
                </Button>
              ))}
            </div>
          </div>
        )}
      {!row.snapshotIssue &&
        row.canCancel &&
        (row.calculationMode !== 'roster' || !!roster) && (
          <div className="space-y-2">
            {cancelTarget?.id === row.id &&
            cancelTarget.version === row.version ? (
              <>
                <p className="text-muted-foreground text-sm" role="status">
                  {lt('withdrawConfirmHelp')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      submit({
                        action: 'cancel',
                        ...(roster ? { format: 'roster-v2' as const } : {}),
                        data: { id: row.id, version: row.version },
                      })
                    }
                  >
                    {lt('withdrawConfirm')}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setCancelTarget(null)}
                  >
                    {lt('withdrawKeep')}
                  </Button>
                </div>
              </>
            ) : (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  setCancelTarget({ id: row.id, version: row.version })
                }
              >
                {t('leave.cancel')}
              </Button>
            )}
          </div>
        )}
      {footer}
    </article>
  );
}
