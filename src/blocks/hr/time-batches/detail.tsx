import { useState } from 'react';

import type {
  TimeBatchConfiguration,
  TimeBatchDetail,
  TimeBatchTemplate,
} from '@/config/hr/time-batches';
import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { AttendanceTimeDetail } from '../attendance-workspace/time-detail';
import {
  bt,
  ErrorNotice,
  Field,
  Notice,
  panelClass,
  QueryBody,
  Status,
  Summary,
  Toggle,
} from './common';
import { BatchItems } from './items';
import { readTimeInput, TimeInput, timeState, TimeValues } from './time-input';
import { BatchUnits } from './units';
import {
  useBatchOperations,
  useBatchQuery,
  type BatchContext,
} from './use-batches';

export function BatchDetail({
  ctx,
  id,
  configuration,
  onBack,
}: {
  ctx: BatchContext;
  id: string;
  configuration: TimeBatchConfiguration;
  onBack: () => void;
}) {
  const query = useBatchQuery<TimeBatchDetail>(ctx, 'batch', { id });
  const [unitId, setUnitId] = useState('');
  const [timesheetId, setTimesheetId] = useState<string | null>(null);
  return (
    <div className="space-y-5">
      <Button variant="outline" onClick={onBack}>
        {bt('backToBatches')}
      </Button>
      <QueryBody query={query}>
        {(batch) => (
          <>
            <section className={panelClass}>
              <div className="flex flex-wrap justify-between gap-3">
                <h2 className="text-xl font-semibold">
                  {batch.siteName} · {batch.date}
                </h2>
                <Status value={batch.status} />
              </div>
              <p className="text-muted-foreground text-xs break-all">
                {bt('batchId')} {batch.id}
              </p>
              <Summary
                rows={[
                  [bt('selected'), batch.selectedCount],
                  [bt('excluded'), batch.excludedCount],
                  [bt('savedTimesheets'), batch.savedCount],
                  [bt('submittedTimesheets'), batch.submittedCount],
                  [bt('unavailable'), batch.unavailableCount],
                  [bt('errors'), batch.errorCount],
                  [bt('warnings'), batch.warningCount],
                  [bt('inputRevision'), batch.inputRevision],
                ]}
              />
              <Notice>
                {bt('fixedSelectionHelp')}{' '}
                {displayDateTime(
                  new Date(batch.selectionCapturedAt),
                  intlLocale(getLocale())
                )}{' '}
                · {bt('atomicityHelp')} {configuration.limits.unitSize}{' '}
                {bt('atomicitySuffix')}
              </Notice>
            </section>
            <TemplateEditor key={batch.inputRevision} batch={batch} />
            <Preview
              batch={batch}
              limit={configuration.limits.previewPageSize}
            />
            <BatchUnits
              companyId={ctx.companyId}
              batch={batch}
              onItems={(value) => {
                setUnitId(value);
                setTimesheetId(null);
                requestAnimationFrame(() =>
                  document
                    .getElementById('time-batch-items')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                );
              }}
            />
            <BatchItems
              key={unitId}
              ctx={ctx}
              batch={batch}
              unitId={unitId}
              onUnit={setUnitId}
              onOpen={(value) => {
                setTimesheetId(value);
                requestAnimationFrame(() =>
                  document
                    .getElementById('time-batch-target')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                );
              }}
            />
            {timesheetId && (
              <div id="time-batch-target" className="space-y-3">
                <Notice>{bt('existingTimeHelp')}</Notice>
                <AttendanceTimeDetail
                  key={timesheetId}
                  ctx={ctx}
                  id={timesheetId}
                  onClose={() => setTimesheetId(null)}
                />
              </div>
            )}
            {batch.canCancel && <CancelBatch batch={batch} />}
          </>
        )}
      </QueryBody>
    </div>
  );
}
function TemplateEditor({ batch }: { batch: TimeBatchDetail }) {
  const [editing, setEditing] = useState(false);
  const [empty, setEmpty] = useState(batch.template === null);
  const [input, setInput] = useState(() => timeState(batch.template));
  const [error, setError] = useState<Error | null>(null);
  const { run, busy, unresolved } = useBatchOperations();
  const save = async () => {
    setError(null);
    try {
      const template = empty
        ? null
        : (readTimeInput(input, false) as TimeBatchTemplate);
      await run({
        action: 'batch.update',
        data: { id: batch.id, version: batch.version, template },
      });
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(bt('requestFailed')));
    }
  };
  return (
    <section className={panelClass}>
      <div className="flex justify-between gap-3">
        <h3 className="text-lg font-semibold">{bt('template')}</h3>
        {batch.canEdit && !editing && (
          <Button
            variant="outline"
            disabled={busy || unresolved}
            onClick={() => {
              // The editor stays mounted across refetches, so start from the
              // current saved template, not the one seen when it mounted.
              setInput(timeState(batch.template));
              setEmpty(batch.template === null);
              setError(null);
              setEditing(true);
            }}
          >
            {bt('editTemplate')}
          </Button>
        )}
      </div>
      <Notice>{bt('templateScopeHelp')}</Notice>
      {!editing ? (
        <TimeValues value={batch.template} />
      ) : (
        <>
          <Toggle
            checked={empty}
            onChange={setEmpty}
            disabled={busy || unresolved}
            label={bt('saveEmptyTemplate')}
          />
          {!empty && (
            <TimeInput
              value={input}
              onChange={setInput}
              disabled={busy || unresolved}
            />
          )}
          <ErrorNotice error={error} />
          <div className="flex gap-2">
            <Button disabled={busy || unresolved} onClick={() => void save()}>
              {bt('saveInput')}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setInput(timeState(batch.template));
                setEmpty(batch.template === null);
                setError(null);
              }}
            >
              {bt('discardEdits')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
function Preview({ batch, limit }: { batch: TimeBatchDetail; limit: number }) {
  const { run, busy, unresolved } = useBatchOperations();
  const [error, setError] = useState<Error | null>(null);
  const preview = async (restart: boolean) => {
    setError(null);
    try {
      await run({
        action: 'batch.preview',
        data: { id: batch.id, version: batch.version, restart },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(bt('requestFailed')));
    }
  };
  return (
    <section className={panelClass}>
      <h3 className="text-lg font-semibold">{bt('preview')}</h3>
      <p role="status">
        {bt('checked')} {batch.previewProcessed} / {batch.selectedCount} ·{' '}
        {bt(batch.previewComplete ? 'previewComplete' : 'previewIncomplete')}
      </p>
      <Notice>
        {bt('previewHelp')} {limit} {bt('previewHelpSuffix')}
      </Notice>
      {batch.previewComplete && batch.errorCount > 0 && (
        <ErrorNotice error={bt('previewHasErrors')} />
      )}
      <ErrorNotice error={error} />
      {batch.canPreview && (
        <div className="flex flex-wrap gap-2">
          {!batch.previewComplete && (
            <Button
              disabled={busy || unresolved}
              onClick={() => void preview(false)}
            >
              {bt(batch.previewProcessed ? 'continuePreview' : 'startPreview')}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy || unresolved}
            onClick={() => void preview(true)}
          >
            {bt('restartPreview')}
          </Button>
        </div>
      )}
    </section>
  );
}
function CancelBatch({ batch }: { batch: TimeBatchDetail }) {
  const { run, busy, unresolved } = useBatchOperations();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const cancel = async () => {
    if (!reason.trim()) return;
    setError(null);
    try {
      await run({
        action: 'batch.cancel',
        data: { id: batch.id, version: batch.version, reason: reason.trim() },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(bt('requestFailed')));
    }
  };
  return (
    <section className={panelClass}>
      <h3 className="font-semibold">{bt('cancelRemaining')}</h3>
      <Notice>{bt('cancelHelp')}</Notice>
      <Field label={bt('reason')}>
        <Textarea
          maxLength={4000}
          value={reason}
          disabled={busy || unresolved}
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      <ErrorNotice error={error} />
      <Button
        variant="outline"
        disabled={busy || unresolved || !reason.trim()}
        onClick={() => void cancel()}
      >
        {bt('cancelRemaining')}
      </Button>
    </section>
  );
}
