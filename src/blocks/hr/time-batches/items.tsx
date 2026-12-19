import { useState } from 'react';

import type {
  TimeBatchDetail,
  TimeBatchItem,
  TimeBatchOverride,
  TimeBatchPage,
} from '@/config/hr/time-batches';
import { Button } from '@/components/ui/button';

import {
  bt,
  Empty,
  ErrorNotice,
  Notice,
  Paging,
  panelClass,
  QueryBody,
  selectClass,
  Status,
} from './common';
import { readTimeInput, TimeInput, timeState, TimeValues } from './time-input';
import {
  useBatchOperations,
  useBatchQuery,
  type BatchContext,
} from './use-batches';

export function BatchItems({
  ctx,
  batch,
  unitId,
  onUnit,
  onOpen,
}: {
  ctx: BatchContext;
  batch: TimeBatchDetail;
  unitId: string;
  onUnit: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const query = useBatchQuery<TimeBatchPage<TimeBatchItem>>(ctx, 'items', {
    id: batch.id,
    ...(unitId ? { unitId } : {}),
    page: String(page),
    pageSize: '20',
  });
  return (
    <section id="time-batch-items" className={panelClass}>
      <h3 className="text-lg font-semibold">{bt('peopleAndIssues')}</h3>
      <select
        aria-label={bt('unitFilter')}
        className={selectClass}
        value={unitId}
        onChange={(event) => onUnit(event.target.value)}
      >
        <option value="">{bt('allUnits')}</option>
        {batch.units.map((unit, index) => (
          <option value={unit.id} key={unit.id}>
            {bt('unit')} {index + 1} · {unit.errorCount} {bt('errors')}
          </option>
        ))}
      </select>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length ? (
              <Empty>{bt('noItems')}</Empty>
            ) : (
              <div className="space-y-4">
                {data.items.map((item) => (
                  <ItemRow
                    key={
                      item.itemId + ':' + item.version + ':' + item.available
                    }
                    item={item}
                    batch={batch}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            )}
            <Paging
              page={page}
              total={data.total}
              pageSize={20}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
function ItemRow({
  item,
  batch,
  onOpen,
}: {
  item: TimeBatchItem;
  batch: TimeBatchDetail;
  onOpen: (id: string) => void;
}) {
  const { run, busy, unresolved } = useBatchOperations();
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(() => timeState(item.override));
  const [error, setError] = useState<Error | null>(null);
  const disabled = busy || unresolved;
  const update = async (changes: {
    override?: TimeBatchOverride;
    excluded?: boolean;
  }) => {
    setError(null);
    try {
      await run({
        action: 'batch.update',
        data: {
          id: batch.id,
          version: batch.version,
          items: [{ itemId: item.itemId, version: item.version, ...changes }],
        },
      });
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(bt('requestFailed')));
    }
  };
  const save = () => {
    try {
      void update({ override: readTimeInput(input, true) }).catch(() => {});
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(bt('requestFailed')));
    }
  };
  if (!item.available)
    return (
      <article className="space-y-3 rounded-lg border p-4">
        <div className="flex justify-between">
          <strong>
            {bt('item')} {item.ordinal + 1}
          </strong>
          <Status value="unavailable" />
        </div>
        <Notice>{bt('unavailableHelp')}</Notice>
        <ErrorNotice error={error} />
        {item.canExclude && !item.excluded && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void update({ excluded: true })}
          >
            {bt('excludeUnavailable')}
          </Button>
        )}
      </article>
    );
  return (
    <article className="space-y-4 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="font-semibold">
          {item.ordinal + 1}. {item.personName}{' '}
          <span className="text-muted-foreground text-sm">
            {item.personCode}
          </span>
        </h4>
        <Status value={item.status} />
      </div>
      {item.issues.length > 0 && (
        <ul className="space-y-2 text-sm">
          {item.issues.map((issue, index) => (
            <li
              key={issue.code + ':' + index}
              className={
                issue.severity === 'error'
                  ? 'text-destructive'
                  : 'text-muted-foreground'
              }
            >
              {bt(issue.severity === 'error' ? 'error' : 'warning')}:{' '}
              {issue.message}
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-2">
        <p className="text-sm font-medium">
          {bt(item.target ? 'savedInput' : 'effectiveInput')}
        </p>
        <TimeValues value={item.effective} />
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer">{bt('showInputSources')}</summary>
        <div className="mt-3 grid gap-5 md:grid-cols-2">
          <div>
            <p className="mb-2 font-medium">{bt('template')}</p>
            <TimeValues value={batch.template} />
          </div>
          <div>
            <p className="mb-2 font-medium">{bt('override')}</p>
            <TimeValues value={item.override} />
          </div>
        </div>
      </details>
      <ErrorNotice error={error} />
      <div className="flex flex-wrap gap-2">
        {item.canEdit && !editing && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => {
              // The row stays mounted across refetches, so start from the
              // current saved override (it may have been cleared or changed).
              setInput(timeState(item.override));
              setError(null);
              setEditing(true);
            }}
          >
            {bt('editOverride')}
          </Button>
        )}
        {item.canExclude && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void update({ excluded: !item.excluded })}
          >
            {bt(item.excluded ? 'include' : 'exclude')}
          </Button>
        )}
        {item.target?.canOpenRecord && (
          <Button variant="outline" onClick={() => onOpen(item.target!.id)}>
            {bt('openTimesheet')} · {bt('timeStatus.' + item.target.status)}
          </Button>
        )}
        {item.target && !item.target.canOpenRecord && (
          <p className="text-muted-foreground text-sm">
            {bt('targetRestricted')}
          </p>
        )}
      </div>
      {editing && item.canEdit && (
        <div className="space-y-4 border-t pt-4">
          <TimeInput
            value={input}
            onChange={setInput}
            override
            disabled={disabled}
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={disabled} onClick={save}>
              {bt('saveOverride')}
            </Button>
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => void update({ override: {} })}
            >
              {bt('clearOverride')}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setInput(timeState(item.override));
                setError(null);
              }}
            >
              {bt('discardEdits')}
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}
