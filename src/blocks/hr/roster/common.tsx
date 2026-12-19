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
export {
  Notice,
  Pager,
  intervalLabel,
  Minutes,
  st,
} from '../scheduling-workspace/common';
export const rt = (key: string) => t('roster.' + key);
export { validDate, rangeDays } from './validation';
export function QueryBody<T>({
  query,
  children,
}: {
  query: UseQueryResult<T, Error>;
  children: (data: T) => ReactNode;
}) {
  // Only the first load replaces the children. A background refetch (after a
  // mutation, a 401/403/404 refresh or window focus) keeps the subtree mounted
  // so its error notices, drafts and paging survive the refresh.
  if (query.isPending || (query.isFetching && query.data === undefined))
    return <p role="status">{rt('loading')}</p>;
  if (query.error)
    return (
      <div className="space-y-3">
        <ErrorNotice error={query.error} />
        <Button variant="outline" onClick={() => void query.refetch()}>
          {rt('refresh')}
        </Button>
      </div>
    );
  return query.data === undefined ? (
    <Empty>{rt('empty')}</Empty>
  ) : (
    children(query.data)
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
export function Label({ group, value }: { group: string; value: string }) {
  const label = rt(group + '.' + value);
  return <span>{label.startsWith('hr.roster.') ? rt('unknown') : label}</span>;
}
