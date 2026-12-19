import { useState } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  PlanningPage,
  PlanningQualification,
  PlanningSkill,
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
  rangeDays,
  Section,
  selectClass,
  validDate,
} from './common';
import { CandidatePicker, RecordPicker } from './pickers';
import {
  usePlanningQuery,
  usePlanningWrite,
  type PlanningContext,
} from './use-planning';

export function Skills({ ctx }: { ctx: PlanningContext }) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState(''),
    [row, setRow] = useState<PlanningSkill | null | undefined>();
  const q = usePlanningQuery<PlanningPage<PlanningSkill>>(ctx, 'skills', {
    page: String(page),
    pageSize: '20',
    ...(status ? { status } : {}),
  });
  return (
    <Section title={pt('skills')}>
      <Notice>{pt('skillsHelp')}</Notice>
      <div className="flex gap-3">
        <Button onClick={() => setRow(null)}>{pt('newSkill')}</Button>
        <select
          aria-label={pt('status')}
          className={selectClass}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{pt('all')}</option>
          {['active', 'inactive'].map((v) => (
            <option key={v} value={v}>
              {pt('status.' + v)}
            </option>
          ))}
        </select>
      </div>
      {row !== undefined && (
        <SkillEditor
          key={row ? row.id + ':' + row.version : 'new'}
          row={row}
          onClose={() => setRow(undefined)}
        />
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="space-y-2">
              {d.items.map((r) => (
                <article
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded border p-4"
                >
                  <div>
                    <strong>{r.name}</strong> · {r.code} ·{' '}
                    <Label group="status" value={r.status} />
                  </div>
                  {r.canEdit && (
                    <Button variant="outline" onClick={() => setRow(r)}>
                      {pt('edit')}
                    </Button>
                  )}
                </article>
              ))}
            </div>
            {!d.items.length && <Notice>{pt('empty')}</Notice>}
            <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
function SkillEditor({
  row,
  onClose,
}: {
  row: PlanningSkill | null;
  onClose: () => void;
}) {
  const op = usePlanningWrite(),
    [error, setError] = useState<Error | null>(null);
  const form = useForm({
    defaultValues: {
      name: row?.name ?? '',
      code: row?.code ?? '',
      status: row?.status ?? 'active',
    },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1).max(100),
        code: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),
        status: z.enum(['active', 'inactive']),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await op.run('skill.save', {
          ...(row ? { id: row.id, version: row.version } : {}),
          ...value,
        });
        onClose();
      } catch (e) {
        setError(e as Error);
      }
    },
  });
  return (
    <form
      className="space-y-4 rounded border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <form.Field name="name">
          {(f) => <TextField field={f} label={pt('name')} required />}
        </form.Field>
        <form.Field name="code">
          {(f) => <TextField field={f} label={pt('code')} required />}
        </form.Field>
      </div>
      <form.Field name="status">
        {(f) => (
          <Field label={pt('status')}>
            <select
              className={selectClass}
              value={f.state.value}
              onChange={(e) =>
                f.handleChange(e.target.value as 'active' | 'inactive')
              }
            >
              {['active', 'inactive'].map((v) => (
                <option key={v} value={v}>
                  {pt('status.' + v)}
                </option>
              ))}
            </select>
          </Field>
        )}
      </form.Field>
      <ErrorNotice error={error} />
      <form.Subscribe selector={(s) => s.errors}>
        {(errors) =>
          errors.length ? <ErrorNotice error={pt('checkFields')} /> : null
        }
      </form.Subscribe>
      <div className="flex gap-2">
        <Button type="submit" disabled={op.busy || op.unresolved}>
          {pt('save')}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          {pt('close')}
        </Button>
      </div>
    </form>
  );
}
export function Qualifications({ ctx }: { ctx: PlanningContext }) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('active'),
    [row, setRow] = useState<PlanningQualification | null | undefined>();
  const q = usePlanningQuery<PlanningPage<PlanningQualification>>(
    ctx,
    'qualifications',
    { page: String(page), pageSize: '20', ...(status ? { status } : {}) }
  );
  return (
    <Section title={pt('qualifications')}>
      <Notice>{pt('qualificationsHelp')}</Notice>
      <div className="flex gap-3">
        <Button onClick={() => setRow(null)}>{pt('newQualification')}</Button>
        <select
          aria-label={pt('status')}
          className={selectClass}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{pt('all')}</option>
          {['active', 'revoked'].map((v) => (
            <option key={v} value={v}>
              {pt('status.' + v)}
            </option>
          ))}
        </select>
      </div>
      {row !== undefined && (
        <QualificationEditor
          key={row ? row.id + ':' + row.version : 'new'}
          ctx={ctx}
          row={row}
          onClose={() => setRow(undefined)}
        />
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="space-y-3">
              {d.items.map((r) => (
                <article key={r.id} className="space-y-2 rounded border p-4">
                  <strong>
                    {r.personName} · {r.skillName}
                  </strong>
                  <p>
                    {r.startOn} – {r.endOn ?? pt('noEnd')} ·{' '}
                    <Label group="status" value={r.status} />
                  </p>
                  <p className="text-sm">{r.reason}</p>
                  {(r.canEdit || r.canRevoke) && (
                    <Button variant="outline" onClick={() => setRow(r)}>
                      {pt('edit')}
                    </Button>
                  )}
                </article>
              ))}
            </div>
            {!d.items.length && <Notice>{pt('empty')}</Notice>}
            <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
function QualificationEditor({
  ctx,
  row,
  onClose,
}: {
  ctx: PlanningContext;
  row: PlanningQualification | null;
  onClose: () => void;
}) {
  const op = usePlanningWrite(),
    [error, setError] = useState<Error | null>(null);
  const form = useForm({
    defaultValues: {
      startOn: row?.startOn ?? '',
      endOn: row?.endOn ?? '',
      personId: row?.personId ?? '',
      skillId: row?.skillId ?? '',
      reason: '',
    },
    validators: {
      onSubmit: z.object({
        startOn: z.string().refine(validDate),
        endOn: z.string().refine((v) => !v || validDate(v)),
        personId: z.string().min(1),
        skillId: z.string().min(1),
        reason: z.string().trim().min(1).max(1000),
      }),
    },
    onSubmit: async ({ value }) => {
      setError(null);
      if (value.endOn && value.endOn < value.startOn) {
        setError(Error(pt('invalidRequest')));
        return;
      }
      try {
        await op.run('qualification.save', {
          ...(row ? { id: row.id, version: row.version } : {}),
          ...value,
          endOn: value.endOn || null,
        });
        onClose();
      } catch (e) {
        setError(e as Error);
      }
    },
  });
  const { startOn, endOn, personId, skillId, reason } = useStore(
    form.store,
    (s) => s.values
  );
  const setStart = (v: string) => form.setFieldValue('startOn', v),
    setEnd = (v: string) => form.setFieldValue('endOn', v),
    setPerson = (v: string) => form.setFieldValue('personId', v),
    setSkill = (v: string) => form.setFieldValue('skillId', v),
    setReason = (v: string) => form.setFieldValue('reason', v);
  return (
    <form
      className="space-y-4 rounded border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={pt('startOn')}>
          <Input
            required
            type="date"
            value={startOn}
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label={pt('endOn')} hint={pt('openEndHelp')}>
          <Input
            type="date"
            value={endOn}
            min={startOn}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
      </div>
      {row ? (
        <p>
          {row.personName} · {row.skillName}
        </p>
      ) : (
        <>
          <CandidatePicker
            ctx={ctx}
            startOn={startOn}
            endOn={startOn}
            single
            value={{ mode: 'explicit', personIds: personId ? [personId] : [] }}
            onChange={(v) => setPerson(v.personIds?.[0] ?? '')}
          />
          <RecordPicker
            ctx={ctx}
            view="skills"
            params={{ status: 'active' }}
            value={skillId ? [skillId] : []}
            label={pt('skill')}
            onChange={(ids) => setSkill(ids[0] ?? '')}
          />
        </>
      )}
      <Field label={pt('reason')}>
        <textarea
          required
          maxLength={1000}
          className={selectClass}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <ErrorNotice error={error} />
      <form.Subscribe selector={(s) => s.errors}>
        {(errors) =>
          errors.length ? <ErrorNotice error={pt('checkFields')} /> : null
        }
      </form.Subscribe>
      <div className="flex flex-wrap gap-2">
        {(!row || row.canEdit) && (
          <Button type="submit" disabled={op.busy || op.unresolved}>
            {pt('save')}
          </Button>
        )}
        {row?.canRevoke && (
          <Button
            type="button"
            variant="destructive"
            disabled={op.busy || op.unresolved || !reason.trim()}
            onClick={async () => {
              try {
                await op.run('qualification.revoke', {
                  id: row.id,
                  version: row.version,
                  reason,
                });
                onClose();
              } catch (e) {
                setError(e as Error);
              }
            }}
          >
            {pt('revoke')}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onClose}>
          {pt('close')}
        </Button>
      </div>
    </form>
  );
}
