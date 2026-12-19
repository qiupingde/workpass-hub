import { useState } from 'react';

import type {
  RosterCandidate,
  RosterPage,
  RosterSelection,
  RosterSite,
  RosterSourceKind,
  RosterTeam,
} from '@/config/hr/roster';
import type {
  SchedulePage,
  ScheduleShiftVersion,
} from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Field, Notice, Pager, QueryBody, rt, validDate } from './common';
import {
  useExactQuery,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

export function SourcePicker({
  ctx,
  kind,
  value,
  onChange,
}: {
  ctx: RosterContext;
  kind: 'team' | 'site';
  value: string;
  onChange: (id: string) => void;
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [applied, setApplied] = useState('');
  const query = useRosterQuery<RosterPage<RosterTeam | RosterSite>>(
    ctx,
    kind === 'team' ? 'teams' : 'sites',
    {
      page: String(page),
      pageSize: '10',
      search: applied,
      ...(kind === 'team' ? { status: 'active' } : {}),
    }
  );
  return (
    <div className="space-y-3">
      <Field label={rt('choose.' + kind)}>
        <div className="flex gap-2">
          <Input
            placeholder={kind === 'team' ? rt('searchTeams') : rt('choose.site')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={100}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setApplied(search.trim());
              setPage(1);
            }}
          >
            {rt('search')}
          </Button>
        </div>
      </Field>
      <QueryBody query={query}>
        {(data) => (
          <>
            <div className="flex flex-wrap gap-2">
              {data.items.map((row) => (
                <Button
                  key={row.id}
                  type="button"
                  variant={value === row.id ? 'default' : 'outline'}
                  onClick={() => onChange(row.id)}
                >
                  {row.name}
                </Button>
              ))}
            </div>
            {!data.items.length && <p>{rt('empty')}</p>}
            <Pager
              page={page}
              pageSize={10}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
      {value && (
        <p className="text-xs break-all">
          {rt('selectedReference')}: {value}
        </p>
      )}
    </div>
  );
}
export function ShiftPicker({
  ctx,
  value,
  onChange,
}: {
  ctx: RosterContext;
  value: string;
  onChange: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const query = useExactQuery<SchedulePage<ScheduleShiftVersion>>(
    ctx,
    '/api/hr/scheduling',
    { view: 'shifts', status: 'published', page: String(page), pageSize: '10' }
  );
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{rt('publishedShift')}</p>
      <QueryBody query={query}>
        {(data) => (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {data.items.map((row) => (
                <Button
                  key={row.id}
                  className="h-auto justify-start py-3 text-left whitespace-normal"
                  type="button"
                  variant={value === row.id ? 'default' : 'outline'}
                  disabled={!row.definition.enabled}
                  onClick={() => onChange(row.id)}
                >
                  {row.definition.name} · v{row.revision} ·{' '}
                  {row.definition.validFrom}–
                  {row.definition.validUntil || rt('noEnd')}
                </Button>
              ))}
            </div>
            {!data.items.length && <Notice>{rt('noPublishedShifts')}</Notice>}
            <Pager
              page={page}
              pageSize={10}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
      {value && (
        <p className="text-xs break-all">
          {rt('selectedReference')}: {value}
        </p>
      )}
    </div>
  );
}
export function CandidatePicker({
  ctx,
  kind,
  sourceId,
  sourcePlanId,
  startOn,
  endOn,
  value,
  onChange,
  maxPeople,
  single = false,
}: {
  ctx: RosterContext;
  kind: RosterSourceKind;
  sourceId: string;
  sourcePlanId?: string;
  startOn: string;
  endOn: string;
  value: RosterSelection;
  onChange: (v: RosterSelection) => void;
  maxPeople: number;
  single?: boolean;
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [applied, setApplied] = useState('');
  const enabled =
    validDate(startOn) &&
    validDate(endOn) &&
    startOn <= endOn &&
    (!!sourcePlanId || !['team', 'site'].includes(kind) || !!sourceId);
  const query = useRosterQuery<RosterPage<RosterCandidate>>(
    ctx,
    'candidates',
    {
      ...(sourcePlanId
        ? { sourcePlanId }
        : { sourceKind: kind, ...(sourceId ? { sourceId } : {}) }),
      startOn,
      endOn,
      search: applied,
      page: String(page),
      pageSize: '20',
    },
    enabled
  );
  const explicit = new Set(value.personIds || []),
    excluded = new Set(value.excludedPersonIds || []);
  const change = (id: string, checked: boolean) => {
    if (single) {
      onChange({ mode: 'explicit', personIds: checked ? [id] : [] });
      return;
    }
    if (value.mode === 'all_matching') {
      checked ? excluded.delete(id) : excluded.add(id);
      onChange({ ...value, excludedPersonIds: [...excluded] });
    } else {
      checked ? explicit.add(id) : explicit.delete(id);
      onChange({ mode: 'explicit', personIds: [...explicit] });
    }
  };
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">
        {rt(single ? 'choosePerson' : 'choosePeople')}
      </h3>
      <div className="flex gap-2">
        <Input
          aria-label={rt('searchPeople')}
          placeholder={rt('searchPeople')}
          value={search}
          maxLength={100}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setApplied(search.trim());
            setPage(1);
            onChange({ mode: 'explicit', personIds: [] });
          }}
        >
          {rt('search')}
        </Button>
      </div>
      {!enabled ? (
        <Notice>{rt('chooseScopeFirst')}</Notice>
      ) : (
        <QueryBody query={query}>
          {(data) => (
            <>
              {!single && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!data.total || data.total > maxPeople}
                    onClick={() =>
                      onChange({
                        mode: 'all_matching',
                        search: applied,
                        excludedPersonIds: [],
                      })
                    }
                  >
                    {rt('selectAllMatching')} ({data.total})
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      onChange({ mode: 'explicit', personIds: [] })
                    }
                  >
                    {rt('clearSelection')}
                  </Button>
                  <span>
                    {rt('selectedPeople')}:{' '}
                    {value.mode === 'all_matching'
                      ? Math.max(0, data.total - excluded.size)
                      : explicit.size}{' '}
                    / {maxPeople}
                  </span>
                </div>
              )}
              {value.mode === 'all_matching' && (
                <Notice>{rt('allMatchingHelp')}</Notice>
              )}
              <div className="divide-y">
                {data.items.map((row) => {
                  const checked =
                    value.mode === 'all_matching'
                      ? !excluded.has(row.id)
                      : explicit.has(row.id);
                  return (
                    <label
                      key={row.id}
                      className="flex cursor-pointer items-start gap-3 py-3"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          !checked &&
                          !single &&
                          value.mode === 'explicit' &&
                          explicit.size >= maxPeople
                        }
                        onChange={(e) => change(row.id, e.target.checked)}
                      />
                      <span>
                        <strong className="text-sm">
                          {row.name} · {row.personCode}
                        </strong>
                        <span className="text-muted-foreground block text-xs">
                          {rt('eligibleDays')}: {row.eligibleDays} ·{' '}
                          {row.eligibleWindows
                            .map((w) => w.startOn + '–' + w.endOn)
                            .join(' / ')}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {!data.items.length && <p>{rt('empty')}</p>}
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
