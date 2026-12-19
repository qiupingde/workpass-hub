import { useState } from 'react';

import type {
  ScheduleConfiguration,
  SchedulePage,
  ScheduleShiftVersion,
} from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';

import {
  Empty,
  ErrorNotice,
  Field,
  intervalLabel,
  Notice,
  Pager,
  selectClass,
  st,
} from './common';
import { ShiftEditor } from './shift-editor';
import {
  useScheduleQuery,
  useScheduleWrite,
  type ScheduleContext,
} from './use-scheduling';

export function Shifts({
  ctx,
  configuration,
}: {
  ctx: ScheduleContext;
  configuration: ScheduleConfiguration;
}) {
  const [status, setStatus] = useState('published');
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<{
    record?: ScheduleShiftVersion;
    copy?: boolean;
  } | null>(null);
  const query = useScheduleQuery<SchedulePage<ScheduleShiftVersion>>(
    ctx,
    'shifts',
    { status, page: String(page), pageSize: '10' }
  );
  const write = useScheduleWrite(ctx);
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label={st('versionStatus')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
              setEdit(null);
            }}
          >
            <option value="published">{st('status.published')}</option>
            {configuration.canManage && (
              <option value="draft">{st('status.draft')}</option>
            )}
          </select>
        </Field>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {st('refresh')}
          </Button>
          {configuration.canManage && (
            <Button onClick={() => setEdit({})}>{st('newShift')}</Button>
          )}
        </div>
      </div>
      <Notice>{st('versionHelp')}</Notice>
      <ErrorNotice error={query.error || write.error} />
      {query.isFetching ? (
        <p role="status">{st('loading')}</p>
      ) : query.error ? null : (
        <>
          {!query.data?.items.length && <Empty>{st('noShifts')}</Empty>}
          <div className="space-y-4">
            {query.data?.items.map((record) => (
              <article
                key={record.id}
                className="bg-card space-y-4 rounded-xl border p-5"
              >
                <div className="flex flex-wrap justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">
                      {record.definition.name} · {record.definition.code}
                    </h3>
                    <p className="text-muted-foreground mt-1 text-sm">
                      v{record.revision} · {st('status.' + record.status)}
                      {record.isCurrent ? ' · ' + st('current') : ''} ·{' '}
                      {st(record.definition.enabled ? 'enabled' : 'disabled')}
                    </p>
                  </div>
                  <p className="text-sm">
                    {record.definition.validFrom} –{' '}
                    {record.definition.validUntil || st('noEnd')}
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-7">
                  {record.definition.days.map((day) => (
                    <div
                      key={day.weekday}
                      className="bg-muted/50 space-y-1 rounded-md p-3 text-xs"
                    >
                      <strong>{st('weekday.' + day.weekday)}</strong>
                      <p>{st('dayType.' + day.dayType)}</p>
                      <p>{intervalLabel(day.startMinute, day.endMinute)}</p>
                      <p>
                        {st('fixedBreaks')}: {day.breaks.length}
                      </p>
                    </div>
                  ))}
                </div>
                {configuration.canManage && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={write.isPending}
                      onClick={() => setEdit({ record })}
                    >
                      {st(
                        record.status === 'published' ? 'newRevision' : 'edit'
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={write.isPending}
                      onClick={() => setEdit({ record, copy: true })}
                    >
                      {st('copyShift')}
                    </Button>
                    {record.status === 'draft' && (
                      <Button
                        disabled={write.isPending || !!edit}
                        onClick={() =>
                          write.mutate(
                            {
                              action: 'shift.publish',
                              data: { id: record.id, version: record.version },
                            },
                            {
                              onSuccess: () => {
                                setStatus('published');
                                setPage(1);
                              },
                            }
                          )
                        }
                      >
                        {st('publish')}
                      </Button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
          <Pager
            page={page}
            pageSize={10}
            total={query.data?.total ?? 0}
            onPage={setPage}
          />
        </>
      )}
      {edit && configuration.canManage && !query.error && (
        <div hidden={query.isFetching}>
          <ShiftEditor
            key={`${edit.record?.id ?? 'new'}:${edit.copy ? 'copy' : 'edit'}`}
            ctx={ctx}
            record={edit.record}
            copy={edit.copy}
            maxBreaks={configuration.limits.maxBreaks}
            close={() => setEdit(null)}
            onSaved={() => {
              setEdit(null);
              setStatus('draft');
              setPage(1);
            }}
          />
        </div>
      )}
    </section>
  );
}
