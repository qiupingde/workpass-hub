import { useState } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { z } from 'zod';

import type { RosterSelection } from '@/config/hr/roster';
import type { PlanningDemand, PlanningRun } from '@/config/hr/roster-planning';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  ErrorNotice,
  Field,
  Notice,
  pt,
  rangeDays,
  Section,
  selectClass,
  validDate,
} from './common';
import { CandidatePicker, RecordPicker } from './pickers';
import { usePlanningWrite, type PlanningContext } from './use-planning';
import { validPlanningSelection } from './validation';

export function RequestEditor({
  ctx,
  row,
  onClose,
}: {
  ctx: PlanningContext;
  row?: PlanningRun;
  onClose: () => void;
}) {
  const op = usePlanningWrite(),
    [error, setError] = useState<Error | null>(null);
  const form = useForm({
    defaultValues: {
      name: row?.name ?? '',
      startOn: row?.startOn ?? '',
      endOn: row?.endOn ?? '',
      profileId: row?.profile.id ?? '',
      reason: row?.reason ?? '',
      selection: {
        mode: 'explicit',
        personIds: row?.people.map((p) => p.id) ?? [],
      } as RosterSelection,
      demands: structuredClone(row?.demands ?? []),
    },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1).max(100),
        startOn: z.string().refine(validDate),
        endOn: z.string().refine(validDate),
        profileId: z.string().min(1),
        reason: z.string().trim().min(1).max(1000),
        selection: z.custom<RosterSelection>(validPlanningSelection),
        demands: z
          .array(
            z.object({
              id: z.string().min(1),
              businessDate: z.string().refine(validDate),
              siteId: z.string().min(1),
              shiftId: z.string().min(1),
              requiredSkillIds: z.array(z.string()).max(8),
              headcount: z.number().int().min(1).max(100),
            })
          )
          .min(1)
          .max(200),
      }),
    },
    onSubmit: async ({ value }) => {
      setError(null);
      const days = rangeDays(value.startOn, value.endOn);
      if (
        days < 1 ||
        days > 31 ||
        value.demands.some(
          (d) => d.businessDate < value.startOn || d.businessDate > value.endOn
        ) ||
        value.demands.reduce((n, d) => n + d.headcount, 0) > 1000
      ) {
        setError(Error(pt('invalidDemand')));
        return;
      }
      try {
        await op.run(
          row ? 'run.update' : 'run.create',
          row
            ? {
                id: row.id,
                version: row.version,
                name: value.name,
                profileId: value.profileId,
                reason: value.reason,
                demands: value.demands,
              }
            : value
        );
        if (row) onClose();
      } catch (e) {
        setError(e as Error);
      }
    },
  });
  const v = useStore(form.store, (s) => s.values);
  const dates = (key: 'startOn' | 'endOn', value: string) => {
    form.setFieldValue(key, value);
    form.setFieldValue('selection', { mode: 'explicit', personIds: [] });
  };
  return (
    <Section title={pt(row ? 'editRun' : 'newRun')}>
      <Notice>{pt(row ? 'editInvalidates' : 'createHelp')}</Notice>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(f) => <TextField field={f} label={pt('name')} required />}
        </form.Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['startOn', 'endOn'] as const).map((k) => (
            <Field key={k} label={pt(k)}>
              <Input
                type="date"
                required
                disabled={!!row}
                value={v[k]}
                onChange={(e) => dates(k, e.target.value)}
              />
            </Field>
          ))}
        </div>
        {row ? (
          <Notice>
            {pt('fixedPeople')}: {row.peopleCount} ·{' '}
            {row.people.map((p) => p.personName).join(' / ')}
          </Notice>
        ) : (
          <CandidatePicker
            key={v.startOn + ':' + v.endOn}
            ctx={ctx}
            startOn={v.startOn}
            endOn={v.endOn}
            value={v.selection}
            onChange={(s) => form.setFieldValue('selection', s)}
          />
        )}
        <RecordPicker
          ctx={ctx}
          view="profiles"
          params={{ status: 'published' }}
          value={v.profileId ? [v.profileId] : []}
          label={pt('publishedProfile')}
          onChange={(ids) => form.setFieldValue('profileId', ids[0] ?? '')}
        />
        <DemandEditor
          ctx={ctx}
          startOn={v.startOn}
          endOn={v.endOn}
          demands={v.demands}
          initialLabels={row?.demandLabels}
          onChange={(d) => form.setFieldValue('demands', d)}
        />
        <form.Field name="reason">
          {(f) => <TextField field={f} label={pt('reason')} required />}
        </form.Field>
        <ErrorNotice error={error} />
        <form.Subscribe selector={(s) => s.errors}>
          {(errors) =>
            errors.length > 0 ? <ErrorNotice error={pt('checkFields')} /> : null
          }
        </form.Subscribe>
        <div className="flex gap-2">
          <Button type="submit" disabled={op.busy || op.unresolved}>
            {pt('saveDraft')}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            {pt('close')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
function DemandEditor({
  ctx,
  startOn,
  endOn,
  demands,
  initialLabels,
  onChange,
}: {
  ctx: PlanningContext;
  startOn: string;
  endOn: string;
  demands: PlanningDemand[];
  initialLabels?: PlanningRun['demandLabels'];
  onChange: (v: PlanningDemand[]) => void;
}) {
  const [draft, setDraft] = useState<PlanningDemand | null>(null),
    [error, setError] = useState(''),
    [labels, setLabels] = useState<Record<string, string>>({});
  const patch = (v: Partial<PlanningDemand>) =>
    setDraft((d) => (d ? { ...d, ...v } : d));
  const store = () => {
    if (
      !draft ||
      !validDate(draft.businessDate) ||
      draft.businessDate < startOn ||
      draft.businessDate > endOn ||
      !draft.siteId ||
      !draft.shiftId ||
      !Number.isInteger(draft.headcount) ||
      draft.headcount < 1 ||
      draft.headcount > 100
    ) {
      setError(pt('invalidDemand'));
      return;
    }
    const next = demands.some((d) => d.id === draft.id)
      ? demands.map((d) => (d.id === draft.id ? draft : d))
      : [...demands, draft];
    if (next.reduce((n, d) => n + d.headcount, 0) > 1000) {
      setError(pt('invalidDemand'));
      return;
    }
    onChange(next);
    setDraft(null);
    setError('');
  };
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h3 className="text-lg font-semibold">{pt('demands')}</h3>
      <Notice>{pt('demandHelp')}</Notice>
      <p>
        {pt('demandCount')}: {demands.length}/200 · {pt('slotCount')}:{' '}
        {demands.reduce((n, d) => n + d.headcount, 0)}/1000
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={
          demands.length >= 200 ||
          rangeDays(startOn, endOn) < 1 ||
          rangeDays(startOn, endOn) > 31
        }
        onClick={() => {
          setError('');
          setDraft({
            id: crypto.randomUUID(),
            businessDate: startOn,
            siteId: '',
            shiftId: '',
            requiredSkillIds: [],
            headcount: 1,
          });
        }}
      >
        {pt('addDemand')}
      </Button>
      {draft && (
        <div className="bg-muted/30 space-y-4 rounded-lg p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={pt('businessDate')}>
              <Input
                type="date"
                min={startOn}
                max={endOn}
                value={draft.businessDate}
                onChange={(e) =>
                  patch({ businessDate: e.target.value, shiftId: '' })
                }
              />
            </Field>
            <Field label={pt('headcount')}>
              <Input
                type="number"
                min={1}
                max={100}
                step={1}
                value={Number.isFinite(draft.headcount) ? draft.headcount : ''}
                onChange={(e) =>
                  patch({
                    headcount:
                      e.target.value === '' ? NaN : Number(e.target.value),
                  })
                }
              />
            </Field>
          </div>
          <RecordPicker
            ctx={ctx}
            view="sites"
            value={draft.siteId ? [draft.siteId] : []}
            label={pt('site')}
            onChange={(ids, r) => {
              patch({ siteId: ids[0] ?? '' });
              setLabels((l) => ({ ...l, [r.id]: r.name }));
            }}
          />
          {validDate(draft.businessDate) && (
            <RecordPicker
              key={draft.businessDate}
              ctx={ctx}
              view="shifts"
              params={{
                startOn: draft.businessDate,
                endOn: draft.businessDate,
              }}
              value={draft.shiftId ? [draft.shiftId] : []}
              label={pt('shift')}
              onChange={(ids, r) => {
                patch({ shiftId: ids[0] ?? '' });
                setLabels((l) => ({
                  ...l,
                  [r.id]: r.name + ('revision' in r ? ' · v' + r.revision : ''),
                }));
              }}
            />
          )}
          <RecordPicker
            ctx={ctx}
            view="skills"
            params={{ status: 'active' }}
            multiple
            value={draft.requiredSkillIds}
            label={pt('allRequiredSkills')}
            onChange={(ids, r) => {
              patch({ requiredSkillIds: ids });
              setLabels((l) => ({ ...l, [r.id]: r.name }));
            }}
          />
          <ErrorNotice error={error} />
          <div className="flex gap-2">
            <Button type="button" onClick={store}>
              {pt('applyDemand')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDraft(null)}
            >
              {pt('close')}
            </Button>
          </div>
        </div>
      )}
      <div className="space-y-2">
        {demands.map((d, i) => (
          <article className="space-y-2 rounded border p-4" key={d.id}>
            <p>
              <strong>
                {i + 1}. {d.businessDate} · {pt('headcount')}: {d.headcount}
              </strong>
            </p>
            <p className="text-sm break-all">
              {pt('site')}:{' '}
              {labels[d.siteId] ?? initialLabels?.[d.id]?.siteName ?? d.siteId}{' '}
              · {pt('shift')}:{' '}
              {labels[d.shiftId] ??
                initialLabels?.[d.id]?.shiftName ??
                d.shiftId}
            </p>
            <p className="text-sm break-all">
              {pt('allRequiredSkills')}:{' '}
              {d.requiredSkillIds.length
                ? d.requiredSkillIds
                    .map(
                      (id, index) =>
                        labels[id] ??
                        initialLabels?.[d.id]?.skillNames[index] ??
                        id
                    )
                    .join(' / ')
                : pt('noneRequired')}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDraft(structuredClone(d))}
              >
                {pt('edit')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => onChange(demands.filter((x) => x.id !== d.id))}
              >
                {pt('remove')}
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
