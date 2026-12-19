import { useState } from 'react';

import type { PayrollWindowsDetail as PayrollSettlementDetail } from '@/config/hr/payroll-windows';
import { Button } from '@/components/ui/button';

import {
  ErrorNotice,
  Issues,
  Note,
  Notice,
  pt,
  timestamp,
  Toggle,
} from './common';
import { usePayrollWrite } from './use-payroll';

export function PayrollActions({
  value: d,
  onRefresh,
}: {
  value: PayrollSettlementDetail;
  onRefresh: () => void;
}) {
  const [action, setAction] = useState(''),
    [reason, setReason] = useState(''),
    [check, setCheck] = useState(false),
    [error, setError] = useState<unknown>();
  const ops = usePayrollWrite();
  const p = d.publication;
  const choose = (v: string) => {
    setAction(v);
    setReason('');
    setCheck(false);
    setError(null);
  };
  const run = async () => {
    if (!check) return;
    try {
      if (
        action === 'approve' &&
        d.canApprove &&
        d.calculationId &&
        d.sourceFingerprint &&
        d.sourceCurrent === true &&
        reason.trim()
      )
        await ops.run('approve', {
          id: d.id,
          version: d.version,
          calculationId: d.calculationId,
          expectedSourceFingerprint: d.sourceFingerprint,
          reason,
        });
      else if (action === 'publish' && d.canPublish && d.calculationId)
        await ops.run('publication.publish', {
          id: d.id,
          version: d.version,
          calculationId: d.calculationId,
          expectedLatestPublicationId: p?.id ?? null,
          confirmedRelease: true,
        });
      else if (action === 'withdraw' && p?.canWithdraw && reason.trim())
        await ops.run('publication.withdraw', {
          publicationId: p.id,
          version: p.version,
          reason,
        });
      else if (
        action === 'acknowledge' &&
        p?.canAcknowledge &&
        d.status !== 'void'
      )
        await ops.run('acknowledge', {
          publicationId: p.id,
          publicationVersion: p.contentVersion,
          acknowledgedRead: true,
        });
      else if (
        ((action === 'void' && d.canVoid) ||
          (action === 'voidAndReopen' && d.canVoidAndReopen)) &&
        reason.trim()
      )
        await ops.run(action as 'void' | 'voidAndReopen', {
          id: d.id,
          version: d.version,
          reason,
        });
      else return;
      setAction('');
    } catch (e) {
      setError(e);
    }
  };
  const requiresReason = [
    'approve',
    'withdraw',
    'void',
    'voidAndReopen',
  ].includes(action);
  return (
    <section className="space-y-4">
      <Notice>{pt('stateSeparation')}</Notice>
      {d.period.kind !== 'adjustment_payable' && (
        <Issues codes={d.voidBlockerCodes} />
      )}
      {p && (
        <p>
          {pt('publishedAt')}: {timestamp(p.publishedAt, d.period.timezone)} ·{' '}
          {pt(p.status)} · {pt('publicationRevision')} {p.revision}
          {p.acknowledgement
            ? ' · ' +
              pt('acknowledgedAt') +
              ': ' +
              timestamp(p.acknowledgement.acknowledgedAt, d.period.timezone)
            : ''}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {d.canRefresh && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={onRefresh}
          >
            {pt('refreshDraft')}
          </Button>
        )}
        {d.canApprove && (
          <Button
            disabled={ops.busy || ops.unresolved || d.sourceCurrent !== true}
            onClick={() => choose('approve')}
          >
            {pt('approve')}
          </Button>
        )}
        {d.canPublish && (
          <Button
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('publish')}
          >
            {pt('publish')}
          </Button>
        )}
        {p?.canWithdraw && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('withdraw')}
          >
            {pt('withdraw')}
          </Button>
        )}
        {d.canVoid && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('void')}
          >
            {pt('voidAction')}
          </Button>
        )}
        {d.canVoidAndReopen && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('voidAndReopen')}
          >
            {pt('voidAndReopen')}
          </Button>
        )}
        {p?.canAcknowledge && d.status !== 'void' && (
          <Button
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('acknowledge')}
          >
            {pt('acknowledge')}
          </Button>
        )}
      </div>
      {action && (
        <section className="space-y-3 rounded border p-4">
          <h3>{pt(action === 'void' ? 'voidAction' : action)}</h3>
          <Notice>{pt('actionHelp.' + action)}</Notice>
          {requiresReason && (
            <Note label="reason" value={reason} onChange={setReason} />
          )}
          <Toggle
            checked={check}
            onChange={setCheck}
            label={pt(
              action === 'acknowledge'
                ? 'readOnlyAcknowledgement'
                : 'confirmAction'
            )}
          />
          <ErrorNotice error={error} />
          <div className="flex gap-2">
            <Button
              disabled={
                !check ||
                (requiresReason && !reason.trim()) ||
                ops.busy ||
                ops.unresolved
              }
              onClick={() => void run()}
            >
              {pt('confirm')}
            </Button>
            <Button variant="ghost" onClick={() => choose('')}>
              {pt('cancel')}
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
