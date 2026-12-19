import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';

import { Button } from '@/components/ui/button';

import { Empty, ErrorNotice } from '../leave-workspace/common';
import { t } from '../workspace/helpers';

export {
  Empty,
  ErrorNotice,
  Field,
  Toggle,
  panelClass,
  selectClass,
} from '../leave-workspace/common';
export { Notice } from '../scheduling-workspace/common';
export const bt = (key: string) => t('timeBatch.' + key);
export const dateValid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date);
export function QueryBody<T>({
  query,
  children,
}: {
  query: UseQueryResult<T, Error>;
  children: (value: T) => ReactNode;
}) {
  // Only the first load replaces the children. A background refetch keeps
  // BatchOperations and the detail subtree mounted, so a mutation error,
  // item paging, open edits and a typed cancel reason survive the refresh.
  if (query.isPending || (query.isFetching && query.data === undefined))
    return <p role="status">{bt('loading')}</p>;
  if (query.error)
    return (
      <div className="space-y-3">
        <ErrorNotice error={query.error} />
        <Button variant="outline" onClick={() => void query.refetch()}>
          {bt('refresh')}
        </Button>
      </div>
    );
  return query.data === undefined ? (
    <Empty>{bt('empty')}</Empty>
  ) : (
    children(query.data)
  );
}
export function Paging({
  page,
  total,
  pageSize,
  onPage,
  disabled = false,
}: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (value: number) => void;
  disabled?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || page <= 1}
        onClick={() => onPage(page - 1)}
      >
        {bt('previous')}
      </Button>
      <span>
        {bt('page')} {page} / {pages} · {bt('total')} {total}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {bt('next')}
      </Button>
      {page > pages && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onPage(pages)}
        >
          {bt('lastPage')}
        </Button>
      )}
    </div>
  );
}
export function Summary({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mt-1 font-medium break-words">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Status({ value }: { value: string }) {
  const label = bt('status.' + value);
  return (
    <span className="bg-muted inline-block rounded px-2 py-1 text-xs">
      {label.startsWith('hr.timeBatch.') ? bt('unknownStatus') : label}
    </span>
  );
}
