import { useEffect, useState } from 'react';
import {
  useQuery,
  useQueryClient,
  type QueryFilters,
} from '@tanstack/react-query';

import type { HrListPage } from '@/config/hr/types';
import { ApiError, apiGet } from '@/lib/api-client';
import { DataTable, type Column } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from './helpers';
import type { Workspace } from './types';

export const SERVER_LIST_PAGE_SIZE = 12;

/** Server-side query key prefix; `hr-workspace` keeps it invalidated by every workspace mutation. */
export const serverListKey = (
  list: 'people' | 'timesheets',
  companyId: string,
  accessScope: string | undefined
) => ['hr-workspace', 'list', list, companyId, accessScope ?? null] as const;

function useDebounced(value: string, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

/** One server page of a workspace list. Filtering, role scope and paging all happen in the query. */
export function ServerList<T extends { id: string }>({
  list,
  companyId,
  accessScope,
  search,
  filters,
  columns,
  emptyText,
}: {
  list: 'people' | 'timesheets';
  companyId: string;
  accessScope: string | undefined;
  search: string;
  filters: Record<string, string>;
  columns: Column<T>[];
  emptyText: string;
}) {
  const queryClient = useQueryClient();
  const q = useDebounced(search.trim());
  const filterKey = JSON.stringify(filters);
  const listKey = serverListKey(list, companyId, accessScope);
  // The page belongs to one search/filter combination: a new combination starts
  // at page 1 in the same render, so no request goes out for a stale page.
  const scope = JSON.stringify([...listKey, q, filterKey]);
  const [paging, setPaging] = useState({ scope, page: 1 });
  const page = paging.scope === scope ? paging.page : 1;
  const setPage = (next: number) => setPaging({ scope, page: next });
  const params = new URLSearchParams({
    list,
    companyId,
    page: String(page),
    limit: String(SERVER_LIST_PAGE_SIZE),
    ...(q ? { q } : {}),
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
  });
  const query = useQuery({
    queryKey: [...listKey, q, filterKey, page],
    queryFn: async ({ signal }) => {
      try {
        return await apiGet<HrListPage<T>>(
          '/api/hr/workspace?' + params.toString(),
          { signal }
        );
      } catch (error) {
        if (
          error instanceof ApiError &&
          [401, 403, 404].includes(error.httpStatus ?? 0)
        ) {
          // Erase every retained page in the denied scope, including pages no
          // longer mounted. A later network failure cannot expose those rows.
          const deniedLists: QueryFilters = {
            queryKey: ['hr-workspace', 'list'],
            predicate: (entry) =>
              entry.queryKey[3] === companyId &&
              entry.queryKey[4] === accessScope,
          };
          queryClient.setQueriesData<HrListPage<T>>(
            deniedLists,
            (cached) => cached && { ...cached, items: [], total: 0 }
          );
          void queryClient.invalidateQueries({
            ...deniedLists,
            refetchType: 'none',
          });
          const workspaceFilter: QueryFilters = {
            queryKey: ['hr-workspace'],
            predicate: (entry) =>
              entry.queryKey[1] !== 'list' &&
              (entry.state.data as Workspace | undefined)?.company?.id ===
                companyId,
          };
          // The detail dialog also falls back to the workspace bundle. Erase
          // those rows before revalidation, including when offline/paused.
          queryClient.setQueriesData<Workspace>(
            workspaceFilter,
            (cached) => cached && { ...cached, people: [], timesheets: [] }
          );
          void queryClient.invalidateQueries(workspaceFilter);
        }
        throw error;
      }
    },
    enabled: !!companyId && !!accessScope,
    placeholderData: (previous, previousQuery) =>
      accessScope &&
      previousQuery?.state.status === 'success' &&
      !previousQuery.state.isInvalidated &&
      JSON.stringify(previousQuery.queryKey.slice(0, -1)) === scope
        ? previous
        : undefined,
    retry: false,
  });
  const data = accessScope ? query.data : undefined;
  // Rows removed elsewhere can shrink the list below the current page.
  const lastPage = Math.max(
    1,
    Math.ceil((data?.total ?? 0) / SERVER_LIST_PAGE_SIZE)
  );
  useEffect(() => {
    if (data && !query.isPlaceholderData && page > lastPage)
      setPaging({ scope, page: lastPage });
  }, [data, query.isPlaceholderData, page, lastPage, scope]);
  if (query.isError)
    return (
      <div className="space-y-3 py-6">
        <p className="text-destructive text-sm">{query.error.message}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  return (
    <div className="hr-record-grid min-w-0">
      <DataTable
        data={data?.items ?? []}
        columns={columns}
        total={data?.total ?? 0}
        page={page}
        pageSize={SERVER_LIST_PAGE_SIZE}
        onPageChange={setPage}
        rowKey={(r) => r.id}
        emptyText={emptyText}
        loading={query.isFetching}
      />
    </div>
  );
}

/** Status chips in the same style as the finance filters. */
export function StatusFilter({
  value,
  options,
  onChange,
}: {
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <>
      {['', ...options].map((status) => (
        <Button
          key={status || 'all'}
          size="sm"
          variant={value === status ? 'secondary' : 'ghost'}
          aria-pressed={value === status}
          onClick={() => onChange(status)}
        >
          {status ? t('status.' + status) : t('financeFilter.all')}
        </Button>
      ))}
    </>
  );
}

export function DateRangeFilter({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
}) {
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <label className="text-muted-foreground flex items-center gap-2 text-xs">
        {t('from')}
        <Input
          type="date"
          className="h-9 w-40"
          value={from}
          max={to || undefined}
          onChange={(e) => onChange({ from: e.target.value, to })}
        />
      </label>
      <label className="text-muted-foreground flex items-center gap-2 text-xs">
        {t('to')}
        <Input
          type="date"
          className="h-9 w-40"
          value={to}
          min={from || undefined}
          onChange={(e) => onChange({ from, to: e.target.value })}
        />
      </label>
      {(from || to) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange({ from: '', to: '' })}
        >
          {t('choice.clear')}
        </Button>
      )}
    </div>
  );
}
