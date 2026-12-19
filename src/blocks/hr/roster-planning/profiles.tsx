import { useState } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  PlanningPage,
  PlanningProfile,
  PlanningProfileDefinition,
} from '@/config/hr/roster-planning';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  ErrorNotice,
  Field,
  Label,
  Notice,
  Pager,
  pt,
  QueryBody,
  Section,
  selectClass,
  Summary,
} from './common';
import {
  usePlanningQuery,
  usePlanningWrite,
  type PlanningContext,
} from './use-planning';

export function ProfileSummary({
  name,
  revision,
  definition,
}: {
  name: string;
  revision: number;
  definition: Omit<PlanningProfileDefinition, 'applicabilityNote'>;
}) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">
        {pt('profileVersion')}: {name} · v{revision}
      </h3>
      <Summary
        rows={[
          [pt('minRest'), definition.minRestMinutes],
          [pt('weekStartsOn'), pt('weekday.' + definition.weekStartsOn)],
          ...(
            [
              'maxConsecutiveDays',
              'maxNetMinutesPerDay',
              'maxNetMinutesPerWeek',
              'maxNetMinutesPerMonth',
            ] as const
          ).map(
            (k) =>
              [
                pt(k),
                definition[k] === null ? pt('disabledLimit') : definition[k],
              ] as [string, string | number]
          ),
        ]}
      />
      <Notice>{pt('localClockHelp')}</Notice>
    </section>
  );
}

export function Profiles({ ctx }: { ctx: PlanningContext }) {
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<PlanningProfile | null | undefined>();
  const q = usePlanningQuery<PlanningPage<PlanningProfile>>(ctx, 'profiles', {
    page: String(page),
    pageSize: '10',
  });
  return (
    <Section title={pt('profiles')}>
      <Notice>{pt('profileHelp')}</Notice>
      <Button onClick={() => setSelected(null)}>{pt('newProfile')}</Button>
      {selected !== undefined && (
        <ProfileEditor
          key={selected ? selected.id + ':' + selected.version : 'new'}
          row={selected}
          onClose={() => setSelected(undefined)}
        />
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="space-y-3">
              {d.items.map((r) => (
                <article
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
                >
                  <div>
                    <strong>
                      {r.name} · v{r.revision}
                    </strong>
                    <p>
                      <Label group="status" value={r.status} />
                    </p>
                  </div>
                  <Button variant="outline" onClick={() => setSelected(r)}>
                    {pt(r.status === 'published' ? 'copyDraft' : 'edit')}
                  </Button>
                </article>
              ))}
            </div>
            {!d.items.length && <Notice>{pt('empty')}</Notice>}
            <Pager page={page} pageSize={10} total={d.total} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
function ProfileEditor({
  row,
  onClose,
}: {
  row: PlanningProfile | null;
  onClose: () => void;
}) {
  const op = usePlanningWrite(),
    [error, setError] = useState<Error | null>(null);
  const form = useForm({
    defaultValues: {
      name: row?.name ?? '',
      definition: structuredClone(
        row?.definition ?? {
          minRestMinutes: NaN,
          maxConsecutiveDays: null,
          maxNetMinutesPerDay: null,
          maxNetMinutesPerWeek: null,
          maxNetMinutesPerMonth: null,
          weekStartsOn: NaN,
          applicabilityNote: '',
        }
      ) as PlanningProfileDefinition,
    },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1).max(100),
        definition: z.object({
          minRestMinutes: z.number().int().min(0).max(10080),
          maxConsecutiveDays: z.number().int().min(1).max(31).nullable(),
          maxNetMinutesPerDay: z.number().int().min(0).max(1440).nullable(),
          maxNetMinutesPerWeek: z.number().int().min(0).max(10080).nullable(),
          maxNetMinutesPerMonth: z.number().int().min(0).max(44640).nullable(),
          weekStartsOn: z.number().int().min(0).max(6),
          applicabilityNote: z.string().trim().min(1).max(2000),
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      setError(null);
      try {
        await op.run('profile.save', {
          ...(row ? { id: row.id, version: row.version } : {}),
          ...value,
        });
        onClose();
      } catch (e) {
        setError(e as Error);
      }
    },
  });
  const values = useStore(form.store, (s) => s.values),
    d = values.definition,
    original = JSON.stringify(row?.definition),
    unchanged =
      !!row && JSON.stringify(d) === original && values.name === row.name;
  const update = (
    key: keyof PlanningProfileDefinition,
    value: number | string | null
  ) => form.setFieldValue('definition', { ...d, [key]: value });
  return (
    <form
      className="space-y-4 rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3 className="font-semibold">
        {pt(row?.status === 'published' ? 'copyDraft' : 'editProfile')}
      </h3>
      {row?.status === 'published' && (
        <Notice>{pt('publishedProfileHelp')}</Notice>
      )}
      <form.Field name="name">
        {(f) => <TextField field={f} label={pt('name')} required />}
      </form.Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={pt('minRest')} hint={pt('localClockHelp')}>
          <Input
            type="number"
            required
            min={0}
            max={10080}
            step={1}
            value={Number.isFinite(d.minRestMinutes) ? d.minRestMinutes : ''}
            onChange={(e) =>
              update(
                'minRestMinutes',
                e.target.value === '' ? NaN : Number(e.target.value)
              )
            }
          />
        </Field>
        <Field label={pt('weekStartsOn')}>
          <select
            required
            className={selectClass}
            value={Number.isFinite(d.weekStartsOn) ? d.weekStartsOn : ''}
            onChange={(e) =>
              update(
                'weekStartsOn',
                e.target.value === '' ? NaN : Number(e.target.value)
              )
            }
          >
            <option value="">{pt('choose')}</option>
            {Array.from({ length: 7 }, (_, i) => (
              <option key={i} value={i}>
                {pt('weekday.' + i)}
              </option>
            ))}
          </select>
        </Field>
        {(
          [
            'maxConsecutiveDays',
            'maxNetMinutesPerDay',
            'maxNetMinutesPerWeek',
            'maxNetMinutesPerMonth',
          ] as const
        ).map((k) => (
          <Field
            key={k}
            label={pt(k)}
            hint={pt(
              k === 'maxConsecutiveDays'
                ? 'consecutiveHelp'
                : 'optionalLimitHelp'
            )}
          >
            <Input
              type="number"
              min={k === 'maxConsecutiveDays' ? 1 : 0}
              max={
                k === 'maxConsecutiveDays'
                  ? 31
                  : k === 'maxNetMinutesPerDay'
                    ? 1440
                    : k === 'maxNetMinutesPerWeek'
                      ? 10080
                      : 44640
              }
              step={1}
              value={d[k] ?? ''}
              onChange={(e) =>
                update(k, e.target.value === '' ? null : Number(e.target.value))
              }
            />
          </Field>
        ))}
      </div>
      <Field label={pt('applicabilityNote')}>
        <textarea
          required
          className={selectClass}
          maxLength={2000}
          value={d.applicabilityNote}
          onChange={(e) => update('applicabilityNote', e.target.value)}
        />
      </Field>
      <ErrorNotice error={error} />
      <form.Subscribe selector={(s) => s.errors}>
        {(errors) =>
          errors.length ? <ErrorNotice error={pt('checkFields')} /> : null
        }
      </form.Subscribe>
      <form.Subscribe selector={(s) => [s.isSubmitting, s.isValid] as const}>
        {([submitting, valid]) => (
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={op.busy || op.unresolved || submitting}
            >
              {pt('saveDraft')}
            </Button>
            {row?.canPublish && (
              <Button
                type="button"
                disabled={!unchanged || !valid || op.busy || op.unresolved}
                onClick={async () => {
                  try {
                    await op.run('profile.publish', {
                      id: row.id,
                      version: row.version,
                      expectedLatestPublishedId: row.latestPublishedId,
                    });
                    onClose();
                  } catch (e) {
                    setError(e as Error);
                  }
                }}
              >
                {pt('publishProfile')}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              {pt('close')}
            </Button>
          </div>
        )}
      </form.Subscribe>
    </form>
  );
}
