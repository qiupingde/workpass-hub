import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  ScheduleAssignment,
  SchedulePage,
  ScheduleShiftVersion,
} from '@/config/hr/scheduling';
import { DataTable } from '@/components/data-table';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import {
  ErrorNotice,
  Field,
  Notice,
  panelClass,
  selectClass,
  st,
} from './common';
import { ShiftPicker } from './shift-picker';
import {
  useScheduleQuery,
  useScheduleWrite,
  type ScheduleContext,
} from './use-scheduling';

function AssignmentEditor({
  ctx,
  personId,
  month,
  record,
  cancelOnly,
  close,
}: {
  ctx: ScheduleContext;
  personId: string;
  month: string;
  record?: ScheduleAssignment;
  cancelOnly?: boolean;
  close: () => void;
}) {
  const [shift, setShift] = useState<ScheduleShiftVersion | null>(null);
  const [error, setError] = useState('');
  const write = useScheduleWrite(ctx);
  const form = useForm({
    defaultValues: {
      startOn: record?.startOn ?? month + '-01',
      endOn: record?.endOn ?? month + '-01',
      reason: '',
    },
    validators: {
      onSubmit: z.object({
        startOn: z.string().min(1, st('required')),
        endOn: z.string().min(1, st('required')),
        reason: z.string().max(1000, st('reasonLimit')),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      if (
        (!cancelOnly && !shift) ||
        (record && !value.reason.trim()) ||
        value.endOn < value.startOn
      ) {
        setError(st('assignmentRequired'));
        return;
      }
      try {
        if (record)
          await write.mutateAsync({
            action: cancelOnly ? 'assignment.cancel' : 'assignment.replace',
            data: {
              id: record.id,
              version: record.version,
              reason: value.reason.trim(),
              ...(!cancelOnly ? { shiftId: shift!.id } : {}),
            },
          });
        else
          await write.mutateAsync({
            action: 'assignment.save',
            data: {
              personId,
              shiftId: shift!.id,
              startOn: value.startOn,
              endOn: value.endOn,
            },
          });
        close();
      } catch {
        /* error shown below */
      }
    },
  });
  return (
    <form
      className={panelClass}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3 className="font-semibold">
        {st(
          cancelOnly
            ? 'cancelAssignment'
            : record
              ? 'replaceAssignment'
              : 'newAssignment'
        )}
      </h3>
      <Notice>{st(record ? 'replaceHelp' : 'assignmentHelp')}</Notice>
      <fieldset disabled={write.isPending} className="space-y-4">
        {record && (
          <p className="text-sm">
            {record.personName} · {record.shiftName} · v{record.shiftRevision}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <form.Field name="startOn">
            {(field) => (
              <TextField
                field={field}
                label={st('startOn')}
                type="date"
                required
                disabled={!!record}
              />
            )}
          </form.Field>
          <form.Field name="endOn">
            {(field) => (
              <TextField
                field={field}
                label={st('endOn')}
                type="date"
                required
                disabled={!!record}
              />
            )}
          </form.Field>
        </div>
        {!cancelOnly && (
          <ShiftPicker ctx={ctx} value={shift} onChange={setShift} />
        )}
        {record && (
          <form.Field name="reason">
            {(field) => (
              <TextField
                field={field}
                label={st('replacementReason')}
                required
              />
            )}
          </form.Field>
        )}
        <ErrorNotice error={error || write.error} />
        <div className="flex gap-2">
          <Button
            type="submit"
            disabled={write.isPending || (!cancelOnly && !shift)}
          >
            {st(cancelOnly ? 'confirmCancellation' : 'saveAssignment')}
          </Button>
          <Button variant="outline" type="button" onClick={close}>
            {st('cancel')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
export function Assignments({
  ctx,
  personId,
  month,
  canManage,
}: {
  ctx: ScheduleContext;
  personId: string;
  month: string;
  canManage: boolean;
}) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('active');
  const [edit, setEdit] = useState<{
    record?: ScheduleAssignment;
    cancelOnly?: boolean;
  } | null>(null);
  const query = useScheduleQuery<SchedulePage<ScheduleAssignment>>(
    ctx,
    'assignments',
    { personId, month, status, page: String(page), pageSize: '10' }
  );
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label={st('assignmentStatus')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
              setEdit(null);
            }}
          >
            {['active', 'replaced', 'cancelled'].map((value) => (
              <option key={value} value={value}>
                {st('status.' + value)}
              </option>
            ))}
          </select>
        </Field>
        {canManage && (
          <Button onClick={() => setEdit({})}>{st('newAssignment')}</Button>
        )}
      </div>
      <ErrorNotice error={query.error} />
      {!query.error && (
        <DataTable
          data={query.isFetching ? [] : (query.data?.items ?? [])}
          total={query.data?.total ?? 0}
          page={page}
          pageSize={10}
          onPageChange={setPage}
          rowKey={(row) => row.id}
          loading={query.isFetching}
          onRefresh={query.refetch}
          emptyText={st('noAssignments')}
          columns={[
            { header: st('person'), cell: (row) => row.personName },
            {
              header: st('shifts'),
              cell: (row) => (
                <span>
                  {row.shiftName} · v{row.shiftRevision}
                </span>
              ),
            },
            {
              header: st('effectiveRange'),
              cell: (row) => (
                <span>
                  {row.startOn} – {row.endOn}
                </span>
              ),
            },
            {
              header: st('assignmentStatus'),
              cell: (row) => st('status.' + row.status),
            },
            ...(canManage
              ? [
                  {
                    header: st('replacementReason'),
                    cell: (row: ScheduleAssignment) => row.reason || '—',
                  },
                  {
                    header: st('actions'),
                    cell: (row: ScheduleAssignment) => (
                      <div className="flex gap-2">
                        {row.canReplace && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEdit({ record: row })}
                          >
                            {st('replace')}
                          </Button>
                        )}
                        {row.canCancel && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setEdit({ record: row, cancelOnly: true })
                            }
                          >
                            {st('cancelAssignment')}
                          </Button>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {query.error && (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {st('refresh')}
        </Button>
      )}
      {edit && canManage && !query.error && !query.isFetching && (
        <AssignmentEditor
          key={`${edit.record?.id ?? 'new'}:${edit.cancelOnly}`}
          ctx={ctx}
          personId={personId}
          month={month}
          record={edit.record}
          cancelOnly={edit.cancelOnly}
          close={() => setEdit(null)}
        />
      )}
    </section>
  );
}
