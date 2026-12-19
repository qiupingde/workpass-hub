import { useState } from 'react';

import type { RosterSelection } from '@/config/hr/roster';
import type {
  PlanningCandidate,
  PlanningPage,
  PlanningProfile,
  PlanningShift,
  PlanningSite,
  PlanningSkill,
} from '@/config/hr/roster-planning';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Field, Notice, Pager, pt, QueryBody, rangeDays } from './common';
import { usePlanningQuery, type PlanningContext } from './use-planning';

type PickRow = PlanningProfile | PlanningShift | PlanningSite | PlanningSkill;
export function RecordPicker({
  ctx,
  view,
  params = {},
  value,
  onChange,
  label,
  multiple = false,
  max = 8,
}: {
  ctx: PlanningContext;
  view: 'profiles' | 'shifts' | 'sites' | 'skills';
  params?: Record<string, string>;
  value: string[];
  onChange: (ids: string[], row: PickRow) => void;
  label: string;
  multiple?: boolean;
  max?: number;
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [applied, setApplied] = useState('');
  const q = usePlanningQuery<PlanningPage<PickRow>>(ctx, view, {
    ...params,
    page: String(page),
    pageSize: '10',
    ...(view === 'profiles' ? {} : { search: applied }),
  });
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">{label}</h3>
      {view !== 'profiles' && (
        <div className="flex gap-2">
          <Input
            aria-label={pt('search')}
            placeholder={pt('name')}
            maxLength={80}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setApplied(search.trim());
              setPage(1);
            }}
          >
            {pt('search')}
          </Button>
        </div>
      )}
      <QueryBody query={q}>
        {(data) => (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {data.items.map((r) => (
                <Button
                  type="button"
                  className="h-auto justify-start py-3 text-left whitespace-normal"
                  key={r.id}
                  disabled={
                    multiple && !value.includes(r.id) && value.length >= max
                  }
                  variant={value.includes(r.id) ? 'default' : 'outline'}
                  onClick={() =>
                    onChange(
                      multiple
                        ? value.includes(r.id)
                          ? value.filter((id) => id !== r.id)
                          : [...value, r.id]
                        : [r.id],
                      r
                    )
                  }
                >
                  {r.name}
                  {'revision' in r ? ` · v${r.revision}` : ''}
                  {'code' in r ? ` · ${r.code}` : ''}
                </Button>
              ))}
            </div>
            {!data.items.length && (
              <Notice>
                {pt(
                  view === 'profiles'
                    ? 'noProfiles'
                    : view === 'shifts'
                      ? 'noShifts'
                      : 'empty'
                )}
              </Notice>
            )}
            <Pager
              page={page}
              pageSize={10}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
      {!!value.length && (
        <p className="text-muted-foreground text-xs break-all">
          {pt('selectedIds')}: {value.join(' / ')}
        </p>
      )}
    </section>
  );
}
export function CandidatePicker({
  ctx,
  startOn,
  endOn,
  value,
  onChange,
  single = false,
}: {
  ctx: PlanningContext;
  startOn: string;
  endOn: string;
  value: RosterSelection;
  onChange: (v: RosterSelection) => void;
  single?: boolean;
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [applied, setApplied] = useState('');
  const enabled =
    rangeDays(startOn, endOn) > 0 && rangeDays(startOn, endOn) <= 31;
  const q = usePlanningQuery<PlanningPage<PlanningCandidate>>(
    ctx,
    'candidates',
    { startOn, endOn, search: applied, page: String(page), pageSize: '20' },
    enabled
  );
  const ids = new Set(value.personIds ?? []),
    excluded = new Set(value.excludedPersonIds ?? []);
  const change = (id: string, checked: boolean) => {
    if (single)
      return onChange({ mode: 'explicit', personIds: checked ? [id] : [] });
    if (value.mode === 'all_matching') {
      checked ? excluded.delete(id) : excluded.add(id);
      onChange({ ...value, excludedPersonIds: [...excluded] });
    } else {
      checked ? ids.add(id) : ids.delete(id);
      onChange({ mode: 'explicit', personIds: [...ids] });
    }
  };
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">{pt(single ? 'person' : 'people')}</h3>
      <div className="flex gap-2">
        <Input
          aria-label={pt('searchPeople')}
          placeholder={pt('searchPeople')}
          value={search}
          maxLength={80}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setApplied(search.trim());
            setPage(1);
            if (value.mode === 'all_matching')
              onChange({ mode: 'explicit', personIds: [] });
          }}
        >
          {pt('search')}
        </Button>
      </div>
      {!enabled ? (
        <Notice>{pt('chooseDates')}</Notice>
      ) : (
        <QueryBody query={q}>
          {(data) => (
            <>
              {!single && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!data.total || data.total > 100}
                    onClick={() =>
                      onChange({
                        mode: 'all_matching',
                        search: applied,
                        excludedPersonIds: [],
                      })
                    }
                  >
                    {pt('selectAllMatching')} ({data.total})
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      onChange({ mode: 'explicit', personIds: [] })
                    }
                  >
                    {pt('clearSelection')}
                  </Button>
                  <span>
                    {pt('selectedCount')}:{' '}
                    {value.mode === 'all_matching'
                      ? Math.max(0, data.total - excluded.size)
                      : ids.size}
                  </span>
                </div>
              )}
              {!single && <Notice>{pt('fixedSelectionHelp')}</Notice>}
              <div className="divide-y">
                {data.items.map((r) => {
                  const checked =
                    value.mode === 'all_matching'
                      ? !excluded.has(r.id)
                      : ids.has(r.id);
                  return (
                    <label
                      className="flex cursor-pointer items-center gap-3 py-3"
                      key={r.id}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          !single &&
                          !checked &&
                          value.mode === 'explicit' &&
                          ids.size >= 100
                        }
                        onChange={(e) => change(r.id, e.target.checked)}
                      />
                      <span>
                        {r.personName} · {r.personCode}
                      </span>
                    </label>
                  );
                })}
              </div>
              {!data.items.length && <Notice>{pt('empty')}</Notice>}
              <Pager
                page={page}
                pageSize={20}
                total={data.total}
                onPage={setPage}
              />
            </>
          )}
        </QueryBody>
      )}
    </section>
  );
}
