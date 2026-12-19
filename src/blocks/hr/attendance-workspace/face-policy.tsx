import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { at, ErrorNotice, Field, QueryBody, selectClass } from './common';
import {
  useAttendanceQuery,
  useAttendanceWrite,
  type AttendanceContext,
} from './use-attendance';

type Policy = { mode: 'automatic' | 'review'; version: number };
function Editor({
  ctx,
  policy,
  locked,
}: {
  ctx: AttendanceContext;
  policy: Policy;
  locked: boolean;
}) {
  const [mode, setMode] = useState(policy.mode);
  const [confirmedRisk, setConfirmedRisk] = useState(false);
  const [reason, setReason] = useState('');
  const unconfiguredPolicy = policy.version === 0;
  const needsConfirmation =
    mode === 'automatic' && (mode !== policy.mode || unconfiguredPolicy);
  const write = useAttendanceWrite<Policy>(ctx);
  return (
    <section className="space-y-4 rounded-xl border p-5">
      <h2 className="font-semibold">{at('face_policy.title')}</h2>
      <p className="text-muted-foreground text-sm">
        {at('face_policy.explanation')}
      </p>
      {unconfiguredPolicy && (
        <p
          role="alert"
          className="rounded-lg border border-amber-500 p-3 text-sm"
        >
          {at(
            policy.mode === 'automatic'
              ? 'face_policy.legacy_automatic'
              : 'face_policy.default_review'
          )}
        </p>
      )}
      <Field label={at('face_policy.label')}>
        <select
          className={selectClass}
          value={mode}
          onChange={(e) => {
            setMode(e.target.value as Policy['mode']);
            setConfirmedRisk(false);
            setReason('');
          }}
          disabled={locked || write.isPending}
        >
          <option value="automatic">{at('face_policy.automatic')}</option>
          <option value="review">{at('face_policy.review')}</option>
        </select>
      </Field>
      {mode === 'automatic' && (
        <p className="text-sm">{at('face_policy.automatic_warning')}</p>
      )}
      {needsConfirmation && (
        <div className="space-y-3 rounded-lg border p-3">
          <Field label={at('face_policy.automatic_reason')}>
            <Textarea
              value={reason}
              maxLength={1000}
              disabled={locked || write.isPending}
              onChange={(event) => {
                setReason(event.target.value);
                setConfirmedRisk(false);
              }}
            />
          </Field>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={confirmedRisk}
              disabled={locked || write.isPending}
              onChange={(event) => setConfirmedRisk(event.target.checked)}
            />
            <span>{at('face_policy.automatic_confirm')}</span>
          </label>
        </div>
      )}
      {write.error && <ErrorNotice error={write.error} />}
      <Button
        disabled={
          locked ||
          write.isPending ||
          (mode === policy.mode && !unconfiguredPolicy) ||
          (needsConfirmation && (!confirmedRisk || !reason.trim()))
        }
        onClick={() =>
          write.mutate({
            action: 'face-policy.save',
            data: {
              mode,
              version: policy.version,
              ...(needsConfirmation
                ? { confirmAutomaticRisk: true, automaticReason: reason.trim() }
                : {}),
            },
          })
        }
      >
        {at('face_policy.save')}
      </Button>
    </section>
  );
}
export function FacePolicyPanel({
  ctx,
  authorityLocked,
}: {
  ctx: AttendanceContext;
  authorityLocked: boolean;
}) {
  const query = useAttendanceQuery<Policy>(ctx, 'face-policy');
  return (
    <QueryBody query={query}>
      {(policy) => (
        <Editor
          key={`${policy.version}:${policy.mode}`}
          ctx={ctx}
          policy={policy}
          locked={authorityLocked || query.isFetching}
        />
      )}
    </QueryBody>
  );
}
