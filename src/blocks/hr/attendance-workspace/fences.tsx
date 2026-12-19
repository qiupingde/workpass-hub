import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  AttendanceFence,
  AttendanceFenceDefinition,
  AttendancePage,
} from '@/config/hr/attendance';
import { ATTENDANCE_FENCE_LIMITS, insideSingapore } from '@/config/hr/geo';
import { DataTable } from '@/components/data-table';
import { TextField } from '@/components/form-field';
import { LocationPicker } from '@/components/hr/location-picker';
import { Button } from '@/components/ui/button';

import { mapLabels } from '../workspace/helpers';
import {
  at,
  ErrorNotice,
  Field,
  Notice,
  panelClass,
  QueryBody,
  selectClass,
} from './common';
import { SitePicker } from './site-picker';
import {
  useAttendanceQuery,
  useAttendanceWrite,
  type AttendanceContext,
} from './use-attendance';

const numbers = [
  'radiusMeters',
  'maxAccuracyMeters',
  'maxLocationAgeSeconds',
  'maxFutureSkewSeconds',
] as const;
const { radiusMeters: radius, maxAccuracyMeters: accuracy } =
  ATTENDANCE_FENCE_LIMITS;
function FenceEditor({
  ctx,
  date,
  record,
  onClose,
}: {
  ctx: AttendanceContext;
  date: string;
  record?: AttendanceFence;
  onClose: () => void;
}) {
  const [siteId, setSiteId] = useState(record?.definition.siteId || '');
  const [point, setPoint] = useState({
    address: '',
    latitude: record ? String(record.definition.latitude) : '',
    longitude: record ? String(record.definition.longitude) : '',
  });
  const [error, setError] = useState('');
  const write = useAttendanceWrite(ctx);
  const form = useForm({
    defaultValues: {
      name: record?.definition.name || '',
      radiusMeters: String(record?.definition.radiusMeters ?? radius.default),
      maxAccuracyMeters: String(
        record?.definition.maxAccuracyMeters ?? accuracy.default
      ),
      maxLocationAgeSeconds: record
        ? String(record.definition.maxLocationAgeSeconds)
        : '',
      maxFutureSkewSeconds: record
        ? String(record.definition.maxFutureSkewSeconds)
        : '',
      mode: record?.definition.mode ?? 'advisory',
    },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1, at('required')).max(100),
        radiusMeters: z.string().min(1, at('required')),
        maxAccuracyMeters: z.string().min(1, at('required')),
        maxLocationAgeSeconds: z.string().min(1, at('required')),
        maxFutureSkewSeconds: z.string().min(1, at('required')),
        mode: z.enum(['advisory', 'required']),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      const definition: AttendanceFenceDefinition = {
        siteId,
        name: value.name.trim(),
        mode: value.mode,
        latitude: point.latitude.trim() ? Number(point.latitude) : NaN,
        longitude: point.longitude.trim() ? Number(point.longitude) : NaN,
        radiusMeters: Number(value.radiusMeters),
        maxAccuracyMeters: Number(value.maxAccuracyMeters),
        maxLocationAgeSeconds: Number(value.maxLocationAgeSeconds),
        maxFutureSkewSeconds: Number(value.maxFutureSkewSeconds),
      };
      if (
        !siteId ||
        numbers.some((key) => !Number.isFinite(definition[key])) ||
        !insideSingapore(definition.latitude, definition.longitude) ||
        definition.radiusMeters < radius.min ||
        definition.radiusMeters > radius.max ||
        definition.maxAccuracyMeters < accuracy.min ||
        definition.maxAccuracyMeters > accuracy.max ||
        [
          definition.maxLocationAgeSeconds,
          definition.maxFutureSkewSeconds,
        ].some((x) => !Number.isInteger(x) || x < 0 || x > 86_400)
      ) {
        setError(at('invalidFence'));
        return;
      }
      try {
        await write.mutateAsync({
          action: 'fence.save',
          data: {
            ...(record ? { id: record.id, version: record.version } : {}),
            definition,
          },
        });
        onClose();
      } catch {
        /* display server error */
      }
    },
  });
  return (
    <section className={panelClass}>
      <h3 className="text-lg font-semibold">
        {at(record?.status === 'published' ? 'newFenceRevision' : 'editFence')}
      </h3>
      {record?.status === 'published' && (
        <Notice>{at('fenceVersionHelp')}</Notice>
      )}
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <fieldset disabled={write.isPending} className="space-y-5">
          <SitePicker
            ctx={ctx}
            date={date}
            value={siteId}
            onChange={(site) => {
              setSiteId(site.id);
              // Start a new rule from the point picked for the worksite.
              if (
                !point.latitude &&
                !point.longitude &&
                insideSingapore(site.latitude, site.longitude)
              )
                setPoint({
                  address: site.address ?? '',
                  latitude: String(site.latitude),
                  longitude: String(site.longitude),
                });
            }}
            disabled={!!record}
          />
          <form.Subscribe selector={(s) => Number(s.values.radiusMeters)}>
            {(radiusMeters) => (
              <div className="space-y-2 text-sm">
                <p className="font-medium">{at('fenceCentre')}</p>
                <LocationPicker
                  value={point}
                  onChange={setPoint}
                  labels={mapLabels()}
                  showAddress={false}
                  radiusMeters={
                    radiusMeters >= radius.min && radiusMeters <= radius.max
                      ? radiusMeters
                      : undefined
                  }
                />
              </div>
            )}
          </form.Subscribe>
          <div className="grid gap-4 sm:grid-cols-2">
            <form.Field name="name">
              {(field) => (
                <TextField field={field} label={at('fenceName')} required />
              )}
            </form.Field>
            {numbers.map((key) => (
              <form.Field key={key} name={key}>
                {(field) => (
                  <TextField field={field} label={at(key)} required />
                )}
              </form.Field>
            ))}
            <form.Field name="mode">
              {(field) => (
                <Field label={at('fenceMode')}>
                  <select
                    className={selectClass}
                    value={field.state.value}
                    onChange={(e) =>
                      field.handleChange(
                        e.target.value as 'advisory' | 'required'
                      )
                    }
                  >
                    <option value="advisory">{at('mode.advisory')}</option>
                    <option value="required">{at('mode.required')}</option>
                  </select>
                </Field>
              )}
            </form.Field>
          </div>
          <Notice>{at('fenceModeHelp')}</Notice>
          <ErrorNotice error={error || write.error} />
          <div className="flex gap-3">
            <Button type="submit">{at('saveDraft')}</Button>
            <Button type="button" variant="outline" onClick={onClose}>
              {at('cancel')}
            </Button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
export function Fences({
  ctx,
  date,
}: {
  ctx: AttendanceContext;
  date: string;
}) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('published');
  const [editing, setEditing] = useState<AttendanceFence | 'new' | null>(null);
  const query = useAttendanceQuery<AttendancePage<AttendanceFence>>(
    ctx,
    'fences',
    { status, page: String(page), pageSize: '20' }
  );
  const write = useAttendanceWrite(ctx);
  return (
    <div className="space-y-5">
      {editing && (
        <FenceEditor
          key={editing === 'new' ? 'new' : editing.id + ':' + editing.version}
          ctx={ctx}
          date={date}
          record={editing === 'new' ? undefined : editing}
          onClose={() => {
            setEditing(null);
            setStatus('draft');
            setPage(1);
          }}
        />
      )}
      <section className={panelClass}>
        <div className="flex flex-wrap justify-between gap-3">
          <h2 className="text-xl font-semibold">{at('fences')}</h2>
          <Button onClick={() => setEditing('new')}>{at('newFence')}</Button>
        </div>
        <Field label={at('status')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="published">{at('status.published')}</option>
            <option value="draft">{at('status.draft')}</option>
          </select>
        </Field>
        <ErrorNotice error={write.error} />
        <QueryBody query={query}>
          {(data) => (
            <>
              <DataTable
                data={data.items}
                total={data.total}
                page={page}
                pageSize={20}
                onPageChange={setPage}
                rowKey={(x) => x.id}
                onRefresh={() => query.refetch()}
                emptyText={at('noFences')}
                columns={[
                  {
                    header: at('fenceName'),
                    cell: (r) => (
                      <div>
                        {r.definition.name}
                        <p className="text-muted-foreground text-xs">
                          {at(
                            r.status === 'published'
                              ? 'fenceRevision'
                              : 'fenceDraftRevision'
                          )}{' '}
                          v{r.revision} ·{' '}
                          {r.isCurrent
                            ? at('current')
                            : at('status.' + r.status)}
                        </p>
                      </div>
                    ),
                  },
                  {
                    header: at('coordinates'),
                    cell: (r) =>
                      `${r.definition.latitude}, ${r.definition.longitude}`,
                  },
                  {
                    header: at('radiusMeters'),
                    cell: (r) => r.definition.radiusMeters,
                  },
                  {
                    header: at('fenceMode'),
                    cell: (r) => at('mode.' + r.definition.mode),
                  },
                  {
                    header: at('actions'),
                    cell: (r) => (
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditing(r)}
                        >
                          {at(
                            r.status === 'published' ? 'newRevision' : 'edit'
                          )}
                        </Button>
                        {r.status === 'draft' && (
                          <Button
                            size="sm"
                            disabled={write.isPending}
                            onClick={() =>
                              write.mutate({
                                action: 'fence.publish',
                                data: { id: r.id, version: r.version },
                              })
                            }
                          >
                            {at('publish')}
                          </Button>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
              {page > Math.max(1, Math.ceil(data.total / 20)) && (
                <Button
                  onClick={() =>
                    setPage(Math.max(1, Math.ceil(data.total / 20)))
                  }
                >
                  {at('lastPage')}
                </Button>
              )}
            </>
          )}
        </QueryBody>
      </section>
    </div>
  );
}
