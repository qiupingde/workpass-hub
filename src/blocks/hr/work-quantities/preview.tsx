import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import type {
  WorkQuantityConfiguration,
  WorkQuantityPerson,
  WorkQuantityPreview,
  WorkQuantityStatement,
} from '@/config/hr/work-quantities';
import { previewWorkQuantities } from '@/lib/hr-work-quantities-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { rangeDays, validDate } from '../roster/validation';
import { ErrorNotice, Field, Notice, Pager, qt, Section } from './common';
import { PersonPicker } from './person-picker';
import { QuantityResult } from './result';
import { SourceRows } from './sources';
import {
  useQuantityReadGuard,
  useQuantityWrite,
  type QuantityContext,
} from './use-quantities';

export function QuantityPreview({
  ctx,
  configuration,
  replacing,
}: {
  ctx: QuantityContext;
  configuration: WorkQuantityConfiguration;
  replacing?: WorkQuantityStatement;
}) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: configuration.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [person, setPerson] = useState<WorkQuantityPerson | null>(
      replacing
        ? { id: replacing.personId, name: replacing.personName, personCode: '' }
        : null
    ),
    [startOn, setStartOn] = useState(replacing?.startOn ?? today),
    [endOn, setEndOn] = useState(replacing?.endOn ?? today),
    [mode, setMode] = useState<'all' | 'allowance_only'>(
      replacing?.preview.mode ?? 'all'
    ),
    [result, setResult] = useState<WorkQuantityPreview | null>(null),
    [error, setError] = useState<Error | null>(null),
    [sourcePage, setSourcePage] = useState(1);
  const guardRead = useQuantityReadGuard(ctx);
  const op = useQuantityWrite(),
    controller = useRef<AbortController | null>(null),
    alive = useRef(true),
    generation = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  const change = () => {
    generation.current++;
    controller.current?.abort();
    setResult(null);
    setError(null);
    setSourcePage(1);
  };
  const preview = useMutation({
    mutationFn: async () => {
      if (!person) throw Error(qt('choosePerson'));
      const sequence = ++generation.current;
      controller.current?.abort();
      const c = new AbortController();
      controller.current = c;
      try {
        const value = await previewWorkQuantities(
          ctx.companyId,
          {
            personId: person.id,
            startOn,
            endOn,
            ...(mode === 'allowance_only' ? { mode } : {}),
          },
          c.signal
        );
        return { value, sequence };
      } catch (error) {
        if (sequence !== generation.current || c.signal.aborted)
          throw new DOMException('Obsolete preview', 'AbortError');
        throw error;
      }
    },
    onSuccess: ({ value, sequence }) => {
      if (alive.current && sequence === generation.current) setResult(value);
    },
    onError: (e) => {
      if (alive.current && !controller.current?.signal.aborted) guardRead(e);
      if (
        alive.current &&
        !controller.current?.signal.aborted &&
        e.name !== 'AbortError'
      )
        setError(e);
    },
  });
  const valid =
    !!person &&
    validDate(startOn) &&
    validDate(endOn) &&
    endOn >= startOn &&
    rangeDays(startOn, endOn) <= configuration.limits.maxPeriodDays;
  const create = async () => {
    if (!result) return;
    setError(null);
    try {
      if (replacing)
        await op.run('statement.replace', {
          id: replacing.id,
          version: replacing.version,
          expectedFingerprint: result.sourceFingerprint,
        });
      else
        await op.run('statement.create', {
          personId: result.personId,
          startOn: result.period.startOn,
          endOn: result.period.endOn,
          ...(result.mode === 'allowance_only' ? { mode: result.mode } : {}),
          expectedFingerprint: result.sourceFingerprint,
        });
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e : Error(qt('requestFailed')));
    }
  };
  return (
    <Section title={qt(replacing ? 'replacePreview' : 'newStatement')}>
      <Notice>{qt(replacing ? 'replaceHelp' : 'previewHelp')}</Notice>
      <Notice>{qt('modeHelp')}</Notice>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          setResult(null);
          if (valid) preview.mutate();
        }}
      >
        <Field label={qt('mode')}>
          <select
            className="border-input bg-background min-h-10 w-full rounded-md border p-2"
            value={mode}
            disabled={!!replacing}
            onChange={(e) => {
              change();
              setMode(e.target.value as typeof mode);
            }}
          >
            <option value="all">{qt('modeAll')}</option>
            <option value="allowance_only">{qt('modeAllowanceOnly')}</option>
          </select>
        </Field>
        {replacing ? (
          <p>
            {person?.name} · {startOn} – {endOn}
          </p>
        ) : (
          <>
            <PersonPicker
              ctx={ctx}
              value={person}
              onChange={(p) => {
                change();
                setPerson(p);
              }}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={qt('startOn')}>
                <Input
                  required
                  type="date"
                  min="2000-01-01"
                  max="2199-12-31"
                  value={startOn}
                  onChange={(e) => {
                    change();
                    setStartOn(e.target.value);
                  }}
                />
              </Field>
              <Field label={qt('endOn')}>
                <Input
                  required
                  type="date"
                  min={startOn}
                  max="2199-12-31"
                  value={endOn}
                  onChange={(e) => {
                    change();
                    setEndOn(e.target.value);
                  }}
                />
              </Field>
            </div>
          </>
        )}
        <p className="text-muted-foreground text-sm">
          {qt('periodLimit')} {configuration.limits.maxPeriodDays} ·{' '}
          {qt('timezone')}: {configuration.timezone}
        </p>
        <Button
          type="submit"
          disabled={!valid || preview.isPending || op.busy || op.unresolved}
        >
          {qt(preview.isPending ? 'calculating' : 'preview')}
        </Button>
      </form>
      <ErrorNotice error={error} />
      {result && (
        <>
          <QuantityResult value={result} />
          <Button
            disabled={
              op.busy ||
              op.unresolved ||
              !result.canCreate ||
              (!!replacing && !replacing.canReplace)
            }
            onClick={() => void create()}
          >
            {qt(replacing ? 'createReplacement' : 'saveStatementDraft')}
          </Button>
          <h3 className="font-semibold">{qt('sourceReferences')}</h3>
          <SourceRows
            key={sourcePage}
            ctx={ctx}
            items={result.sourceReferences.slice(
              (sourcePage - 1) * 20,
              sourcePage * 20
            )}
          />
          <Pager
            page={sourcePage}
            pageSize={20}
            total={result.sourceReferences.length}
            onPage={setSourcePage}
          />
        </>
      )}
    </Section>
  );
}
