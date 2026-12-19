import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import type {
  ScheduleConfiguration,
  ScheduleInterval,
  SchedulePreview,
  SchedulePreviewInput,
} from '@/config/hr/scheduling';
import { apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { ErrorNotice, Field, Notice, st, Toggle } from './common';
import { IntervalEditor } from './interval-editor';
import { PreviewResult } from './preview-result';
import { useScheduleWrite, type ScheduleContext } from './use-scheduling';

export function SchedulePreviewPanel({
  ctx,
  personId,
  initialDate,
  configuration,
}: {
  ctx: ScheduleContext;
  personId: string;
  initialDate: string;
  configuration: ScheduleConfiguration;
}) {
  const [businessDate, setDate] = useState(initialDate);
  const [observed, setObserved] = useState<ScheduleInterval[]>([]);
  const [actualBreaks, setActualBreaks] = useState<ScheduleInterval[]>([]);
  const [early, setEarly] = useState(false);
  const [late, setLate] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const input: SchedulePreviewInput = {
    personId,
    businessDate,
    observed,
    actualBreaks,
    earlyOvertimeConfirmed: early,
    lateOvertimeConfirmed: late,
  };
  const preview = useMutation({
    mutationFn: (value: SchedulePreviewInput) =>
      apiPost<SchedulePreview>('/api/hr/scheduling', {
        companyId: ctx.companyId,
        action: 'preview',
        data: value,
      }),
  });
  const write = useScheduleWrite(ctx);
  const isCurrent =
    !!preview.data &&
    !preview.isPending &&
    !preview.error &&
    JSON.stringify(preview.variables) === JSON.stringify(input);
  const result = isCurrent ? preview.data : null;
  const calculate = () => {
    setError('');
    setSaved('');
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
      [...observed, ...actualBreaks].some(
        (period) =>
          !Number.isInteger(period.startMinute) ||
          !Number.isInteger(period.endMinute) ||
          period.startMinute < 0 ||
          period.endMinute > 2880 ||
          period.endMinute <= period.startMinute
      )
    ) {
      setError(st('invalidObserved'));
      return;
    }
    preview.mutate(structuredClone(input));
  };
  return (
    <section className="space-y-5">
      <Notice>
        {st('simulationHelp')} {st('localClockHelp')}
      </Notice>
      <fieldset
        disabled={preview.isPending || write.isPending}
        className="space-y-4"
      >
        <div className="max-w-sm">
          <Field label={st('businessDate')} hint={st('businessDateHelp')}>
            <Input
              required
              type="date"
              value={businessDate}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
        </div>
        <IntervalEditor
          label={st('observed')}
          items={observed}
          onChange={setObserved}
          max={configuration.limits.maxObservedIntervals}
        />
        <IntervalEditor
          label={st('actualBreaks')}
          items={actualBreaks}
          onChange={setActualBreaks}
          max={configuration.limits.maxObservedIntervals}
        />
        <Notice>{st('breakUnionHelp')}</Notice>
        <Toggle
          label={st('confirmEarly')}
          checked={early}
          onChange={setEarly}
        />
        <Toggle label={st('confirmLate')} checked={late} onChange={setLate} />
        <p className="text-muted-foreground text-xs">
          {st('confirmationHelp')}
        </p>
        <Button onClick={calculate}>{st('calculate')}</Button>
      </fieldset>
      <ErrorNotice error={error || preview.error || write.error} />
      {preview.isPending && <p role="status">{st('calculating')}</p>}
      {preview.data && !isCurrent && !preview.isPending && !preview.error && (
        <Notice>{st('previewStale')}</Notice>
      )}
      {result && (
        <>
          <PreviewResult result={result} companyId={ctx.companyId} />
          {configuration.canManage && (
            <div className="space-y-3 rounded-lg border p-4">
              <p className="text-sm">{st('snapshotHelp')}</p>
              <Button
                disabled={
                  !result.canSaveSnapshot ||
                  result.status !== 'ready' ||
                  write.isPending ||
                  saved === result.fingerprint
                }
                onClick={async () => {
                  try {
                    await write.mutateAsync({
                      action: 'snapshot.save',
                      data: { input, expectedFingerprint: result.fingerprint },
                    });
                    setSaved(result.fingerprint);
                  } catch {
                    /* mutation error visible */
                  }
                }}
              >
                {st(
                  saved === result.fingerprint
                    ? 'snapshotSaved'
                    : 'saveSnapshot'
                )}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
