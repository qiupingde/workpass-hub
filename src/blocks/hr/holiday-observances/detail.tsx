import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import type {
  HolidayObservanceDetail,
  HolidayObservancePreview,
} from '@/config/hr/holiday-observances';
import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { previewHolidays } from '@/lib/hr-holiday-observances-client';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import {
  ErrorNotice,
  ht,
  Issues,
  Note,
  Notice,
  panelClass,
  QueryBody,
  Summary,
  Toggle,
} from './common';
import { ObservanceEditor } from './editor';
import { ObservancePreview } from './preview';
import {
  useHolidayQuery,
  useHolidayReadGuard,
  useHolidayWrite,
  type HolidayContext,
} from './use-holidays';

function Actions({
  ctx,
  row,
}: {
  ctx: HolidayContext;
  row: HolidayObservanceDetail;
}) {
  const ops = useHolidayWrite(),
    guard = useHolidayReadGuard(ctx, 'preview:' + row.id),
    [mode, setMode] = useState<'confirm' | 'cancel'>('confirm'),
    [checked, setChecked] = useState(false),
    [stale, setStale] = useState(false),
    [reason, setReason] = useState(''),
    [error, setError] = useState<unknown>(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const preview = useMutation({
    mutationFn: async (next: 'confirm' | 'cancel') => {
      try {
        const result = {
          mode: next,
          value: await previewHolidays<HolidayObservancePreview>(
            ctx.companyId,
            next === 'confirm'
              ? 'observance.preview'
              : 'observance.cancelPreview',
            next === 'cancel'
              ? { id: row.id, version: row.version }
              : {
                  personId: row.personId,
                  occurrenceId: row.occurrence.id,
                  observedOn: row.observedOn,
                  ...(row.replacesId
                    ? {
                        replacesId: row.replacesId,
                        replacesVersion: row.replacesVersion,
                      }
                    : {}),
                }
          ),
        };
        if (alive.current) guard(null);
        return result;
      } catch (e) {
        if (alive.current) guard(e);
        throw e;
      }
    },
  });
  const current =
    !preview.isPending && !preview.error && preview.data?.mode === mode
      ? preview.data.value
      : null;
  const draftCancel = mode === 'cancel' && row.status === 'draft';
  async function perform() {
    setError(null);
    try {
      await ops.run(
        mode === 'confirm' ? 'observance.confirm' : 'observance.cancel',
        {
          id: row.id,
          version: row.version,
          ...(!draftCancel && current
            ? { fingerprint: current.sourceFingerprint }
            : {}),
          ...(mode === 'confirm' ? { confirmation: true } : {}),
          reason: reason.trim(),
        }
      );
    } catch (e) {
      if (alive.current) setError(e);
    }
  }
  return (
    <section className="space-y-4 border-t pt-4">
      <div className="flex flex-wrap gap-3">
        {row.canPreview && (
          <Button
            type="button"
            variant="outline"
            disabled={ops.busy || ops.unresolved || preview.isPending}
            onClick={() => {
              setMode('confirm');
              setChecked(false);
              setStale(false);
              preview.mutate('confirm');
            }}
          >
            {ht('preview')}
          </Button>
        )}
        {row.canCancel && (
          <Button
            type="button"
            variant="outline"
            disabled={ops.busy || ops.unresolved || preview.isPending}
            onClick={() => {
              setMode('cancel');
              setChecked(false);
              setStale(false);
              preview.reset();
              if (row.status !== 'draft') preview.mutate('cancel');
            }}
          >
            {ht(row.status === 'draft' ? 'cancelDraft' : 'cancelConfirmed')}
          </Button>
        )}
      </div>
      <ErrorNotice error={preview.error} />
      {preview.isPending && <p role="status">{ht('loading')}</p>}
      {current && (
        <ObservancePreview
          key={current.sourceFingerprint + mode}
          ctx={ctx}
          value={current}
          onStale={() => setStale(true)}
        />
      )}
      {stale && <Notice>{ht('previewChanged')}</Notice>}
      {(current || draftCancel) && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void perform();
          }}
        >
          <Notice>
            {ht(
              draftCancel
                ? 'cancelDraftHelp'
                : mode === 'cancel'
                  ? 'cancelHelp'
                  : 'confirmHelp'
            )}
          </Notice>
          <Note
            label="confirmationReason"
            value={reason}
            onChange={setReason}
          />
          <Toggle
            label={ht(
              mode === 'cancel' ? 'acknowledgeCancellation' : 'acknowledge'
            )}
            checked={checked}
            onChange={setChecked}
          />
          <ErrorNotice error={error} />
          <Button
            type="submit"
            disabled={
              ops.busy ||
              ops.unresolved ||
              preview.isPending ||
              stale ||
              !checked ||
              !reason.trim() ||
              (!draftCancel && !current?.canConfirm) ||
              (mode === 'confirm' && !row.canConfirm) ||
              (mode === 'cancel' && !row.canCancel)
            }
          >
            {ht(
              mode === 'confirm'
                ? 'confirm'
                : draftCancel
                  ? 'cancelDraft'
                  : 'confirmCancellation'
            )}
          </Button>
        </form>
      )}
    </section>
  );
}
export function ObservanceDetail({
  ctx,
  id,
  canManage,
  open,
}: {
  ctx: HolidayContext;
  id: string;
  canManage: boolean;
  open: (id: string) => void;
}) {
  const q = useHolidayQuery<HolidayObservanceDetail>(ctx, 'observance', { id }),
    [edit, setEdit] = useState<'edit' | 'replace' | null>(null);
  return (
    <QueryBody query={q}>
      {(row) =>
        edit &&
        canManage &&
        ((edit === 'edit' && row.canEdit) ||
          (edit === 'replace' && row.canReplace)) ? (
          <ObservanceEditor
            key={row.id + ':' + row.version + ':' + edit}
            ctx={ctx}
            initial={row}
            replacing={edit === 'replace'}
            onCancel={() => setEdit(null)}
          />
        ) : (
          <article className={panelClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">{row.personName}</h2>
              <Button
                variant="outline"
                onClick={() => {
                  setEdit(null);
                  void q.refetch();
                }}
              >
                {ht('refresh')}
              </Button>
            </div>
            <Summary
              rows={[
                [ht('status'), ht('status.' + row.status)],
                [ht('originalOn'), row.occurrence.originalOn],
                [ht('observedOn'), row.observedOn],
                [ht('calendarVersion'), row.calendarVersion],
                [
                  ht('confirmedAt'),
                  row.confirmedAt
                    ? displayDateTime(
                        new Date(row.confirmedAt),
                        intlLocale(getLocale())
                      )
                    : null,
                ],
                [ht('confirmedBy'), row.confirmedBy?.name],
                [
                  ht('cancelledAt'),
                  row.cancelledAt
                    ? displayDateTime(
                        new Date(row.cancelledAt),
                        intlLocale(getLocale())
                      )
                    : null,
                ],
                [ht('cancelledBy'), row.cancelledBy?.name],
              ]}
            />
            <Notice>
              {ht(row.sourceCurrent ? 'sourceCurrent' : 'sourceChanged')}
            </Notice>
            <p>
              {ht('component')}:{' '}
              {row.component.configured
                ? row.component.key
                : ht('componentUnconfigured')}
            </p>
            {row.employeeNote && (
              <p>
                {ht('employeeNote')}: {row.employeeNote}
              </p>
            )}
            {canManage && (
              <>
                {row.applicabilityBasis && (
                  <p>
                    {ht('applicabilityBasis')}: {row.applicabilityBasis}
                  </p>
                )}
                {row.managementReason && (
                  <p>
                    {ht('managementReason')}: {row.managementReason}
                  </p>
                )}
                {row.cancellationReason && (
                  <p>
                    {ht('cancellationReason')}: {row.cancellationReason}
                  </p>
                )}
              </>
            )}
            <Issues codes={row.blockerCodes} />
            <div className="flex flex-wrap gap-3">
              {row.replacesId && (
                <Button variant="outline" onClick={() => open(row.replacesId!)}>
                  {ht('previousRecord')}
                </Button>
              )}
              {row.replacedById && (
                <Button
                  variant="outline"
                  onClick={() => open(row.replacedById!)}
                >
                  {ht('replacementRecord')}
                </Button>
              )}
              {canManage && row.canEdit && (
                <Button onClick={() => setEdit('edit')}>
                  {ht('editDraft')}
                </Button>
              )}
              {canManage && row.canReplace && (
                <Button variant="outline" onClick={() => setEdit('replace')}>
                  {ht('replaceTitle')}
                </Button>
              )}
            </div>
            {canManage && (row.canPreview || row.canCancel) && (
              <Actions key={row.id + ':' + row.version} ctx={ctx} row={row} />
            )}
          </article>
        )
      }
    </QueryBody>
  );
}
