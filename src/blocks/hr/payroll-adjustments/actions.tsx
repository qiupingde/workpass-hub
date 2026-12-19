import { useState } from 'react';

import type { PayrollAdjustmentDetail } from '@/config/hr/payroll-adjustments';
import { Button } from '@/components/ui/button';

import { at, ErrorNotice, Note, Notice, timestamp, Toggle } from './common';
import { useAdjustmentWrite } from './use-adjustments';

type Choice =
  | ''
  | 'approve'
  | 'cancel'
  | 'publish'
  | 'withdraw'
  | 'acknowledge';
export function AdjustmentActions({
  value,
  onRefresh,
}: {
  value: PayrollAdjustmentDetail;
  onRefresh: () => void;
}) {
  const [choice, setChoice] = useState<Choice>(''),
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState<Error | null>(null);
  const ops = useAdjustmentWrite(),
    publication = value.publication;
  const choose = (choice: Choice) => {
    setChoice(choice);
    setReason('');
    setConfirmed(false);
    setError(null);
  };
  const requiresReason = ['approve', 'cancel', 'withdraw'].includes(choice);
  const submit = async () => {
    if (!confirmed || (requiresReason && !reason.trim())) return;
    try {
      if (choice === 'approve' && value.canApprove)
        await ops.run(
          'approve',
          {
            id: value.id,
            version: value.version,
            calculationId: value.calculationId,
            expectedSourceFingerprint: value.sourceFingerprint,
            reason,
          },
          value.id
        );
      else if (choice === 'cancel' && value.canCancel)
        await ops.run(
          'cancel',
          { id: value.id, version: value.version, reason },
          value.id
        );
      else if (choice === 'publish' && value.canPublish)
        await ops.run(
          'publication.publish',
          {
            id: value.id,
            version: value.version,
            calculationId: value.calculationId,
          },
          value.id
        );
      else if (choice === 'withdraw' && publication?.canWithdraw)
        await ops.run(
          'publication.withdraw',
          {
            id: publication.id,
            version: publication.version,
            reason,
          },
          value.id
        );
      else if (choice === 'acknowledge' && publication?.canAcknowledge)
        await ops.run(
          'acknowledge',
          {
            id: publication.id,
            version: publication.version,
            caseId: value.id,
            contentVersion: publication.contentVersion,
          },
          value.id
        );
      else return;
      choose('');
    } catch (e) {
      setError(e instanceof Error ? e : Error(at('requestFailed')));
    }
  };
  return (
    <section className="space-y-4">
      <Notice>{at('stateSeparation')}</Notice>
      {publication && (
        <p>
          {at('publishedAt')}: {timestamp(publication.publishedAt)} ·{' '}
          {at('status.' + publication.status)} · {at('revision')}{' '}
          {publication.revision}
          {publication.acknowledgement && (
            <>
              {' '}
              · {at('acknowledgedAt')}:{' '}
              {timestamp(publication.acknowledgement.acknowledgedAt)}
            </>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {value.canRefresh && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={onRefresh}
          >
            {at('refreshDraft')}
          </Button>
        )}
        {value.canApprove && (
          <Button
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('approve')}
          >
            {at('approve')}
          </Button>
        )}
        {value.canCancel && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('cancel')}
          >
            {at('cancelDraft')}
          </Button>
        )}
        {value.canPublish && (
          <Button
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('publish')}
          >
            {at('publish')}
          </Button>
        )}
        {publication?.canWithdraw && (
          <Button
            variant="outline"
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('withdraw')}
          >
            {at('withdraw')}
          </Button>
        )}
        {publication?.canAcknowledge && (
          <Button
            disabled={ops.busy || ops.unresolved}
            onClick={() => choose('acknowledge')}
          >
            {at('acknowledge')}
          </Button>
        )}
      </div>
      {choice && (
        <section className="space-y-3 rounded border p-4">
          <h3 className="font-semibold">
            {at(choice === 'cancel' ? 'cancelDraft' : choice)}
          </h3>
          <Notice>{at('actionHelp.' + choice)}</Notice>
          {requiresReason && (
            <Note
              label="reason"
              value={reason}
              onChange={(reason) => {
                setReason(reason);
                setConfirmed(false);
              }}
            />
          )}
          <Toggle
            checked={confirmed}
            onChange={setConfirmed}
            label={at(
              choice === 'acknowledge'
                ? 'readOnlyAcknowledgement'
                : 'confirmAction'
            )}
          />
          <ErrorNotice error={error} />
          <div className="flex gap-2">
            <Button
              disabled={
                !confirmed ||
                (requiresReason && !reason.trim()) ||
                ops.busy ||
                ops.unresolved
              }
              onClick={() => void submit()}
            >
              {at('confirm')}
            </Button>
            <Button variant="ghost" onClick={() => choose('')}>
              {at('close')}
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
