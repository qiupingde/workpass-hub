import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet } from '@/lib/api-client';
import { hrCalendarDate } from '@/lib/hr-date-display';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  ProjectSalaryAllocation,
  SalaryRecoveryPanel,
} from '../payroll-settlement/project-salary-allocation';
import { useProjectSalaryRecovery } from '../payroll-settlement/project-salary-recovery';
import { t, today } from './helpers';

const text = (key: string) => t('projectSalary.' + key);
const pageSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.string().min(1).max(100),
            version: z.number().int().positive(),
            personId: z.string().min(1).max(100),
            name: z.string(),
            employeeNumber: z.string(),
            period: z.string(),
            currency: z.string(),
            window: z
              .object({
                id: z.string().min(1).max(100),
                version: z.number().int().positive(),
                startOn: z.iso.date(),
                endOn: z.iso.date(),
                postingMonth: z.string(),
              })
              .strict()
              .optional(),
          })
          .strict()
      )
      .max(50),
    nextCursor: z.string().min(1).max(100).nullable(),
  })
  .strict();
type Item = z.infer<typeof pageSchema>['items'][number];
const safeToNavigate = () =>
  window.dispatchEvent(
    new Event('hr:workspace-draft-navigation', { cancelable: true })
  );

export function ProjectSalaryPicker({ companyId }: { companyId: string }) {
  const session = useSession();
  const userId = session.error ? '' : (session.data?.user.id ?? '');
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  const recovery = useProjectSalaryRecovery(companyId, userId);
  const client = useQueryClient();
  const [open, setOpen] = useState(false),
    [period, setPeriod] = useState(() => today().slice(0, 7)),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState<{
      period: string;
      search: string;
      after?: string;
    } | null>(null),
    [pageHistory, setPageHistory] = useState<(string | undefined)[]>([]),
    [selected, setSelected] = useState<Item | null>(null),
    [denied, setDenied] = useState(false);
  const identity = JSON.stringify([companyId, userId, sessionId]);
  const scope = JSON.stringify([companyId, userId]);
  const notifyDenied = () =>
    window.dispatchEvent(
      new CustomEvent('hr:project-salary-access-denied', { detail: scope })
    );
  useEffect(() => {
    const hide = (event: Event) => {
      if ((event as CustomEvent).detail !== scope) return;
      setDenied(true);
      setSelected(null);
      client.removeQueries({
        queryKey: ['project-salary-picker', userId, sessionId, companyId],
      });
    };
    window.addEventListener('hr:project-salary-access-denied', hide);
    return () =>
      window.removeEventListener('hr:project-salary-access-denied', hide);
  }, [client, identity]);
  useEffect(() => {
    setOpen(false);
    setSelected(null);
    setFilter(null);
    setPageHistory([]);
    setDenied(false);
  }, [identity]);
  const key = ['project-salary-picker', userId, sessionId, companyId, filter];
  const query = useQuery({
    queryKey: key,
    enabled: open && !!sessionId && !!filter && !denied,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        companyId,
        view: 'payrolls',
        representation: 'regular_windows_v1',
        period: filter!.period,
        search: filter!.search,
      });
      if (filter!.after) params.set('after', filter!.after);
      const data = pageSchema.parse(
        await apiGet<unknown>('/api/hr/project-salary-allocation?' + params, {
          signal,
        })
      );
      if (
        data.items.some(
          (v) =>
            v.period !== filter!.period ||
            v.currency !== 'SGD' ||
            (!!v.window &&
              (v.window.postingMonth !== v.period ||
                v.window.startOn > v.window.endOn))
        )
      )
        throw Error('Invalid payroll list');
      return data;
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403].includes(query.error.httpStatus ?? 0)
    ) {
      notifyDenied();
    }
  }, [query.error, client, identity]);
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Button
        type="button"
        variant="outline"
        disabled={!sessionId || denied}
        aria-expanded={open}
        onClick={() => {
          if (safeToNavigate()) {
            setSelected(null);
            setOpen(!open);
          }
        }}
      >
        {text('title')}
      </Button>
      {denied && <p role="alert">{text('unavailable')}</p>}
      {open && !denied && (
        <div className="space-y-3">
          {!selected && (
            <SalaryRecoveryPanel
              companyId={companyId}
              sessionId={sessionId}
              recovery={recovery}
              refreshed={() => {
                if (filter) void query.refetch();
              }}
              onAccessDenied={notifyDenied}
            />
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !safeToNavigate())
                return;
              setSelected(null);
              const next = { period, search: search.trim() };
              setPageHistory([]);
              if (
                filter &&
                !filter.after &&
                filter.period === next.period &&
                filter.search === next.search
              )
                void query.refetch();
              else setFilter(next);
            }}
          >
            <label className="space-y-1 text-sm">
              <span>{text('pickerPeriod')}</span>
              <Input
                aria-label={text('pickerPeriod')}
                type="month"
                required
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span>{text('pickerSearch')}</span>
              <Input
                aria-label={text('pickerSearch')}
                maxLength={100}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <Button type="submit">{text('pickerFind')}</Button>
          </form>
          {query.isFetching && <p role="status">{text('pickerLoading')}</p>}
          {query.isError && <p role="alert">{text('unavailable')}</p>}
          {!query.isFetching && !query.isError && query.data && (
            <div className="space-y-2">
              {!query.data.items.length && <p>{text('pickerEmpty')}</p>}
              {query.data.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <div>
                    <strong>{item.name}</strong>
                    <p className="text-muted-foreground text-sm">
                      {item.employeeNumber || text('pickerNoNumber')} ·{' '}
                      {item.period}
                    </p>
                    {item.window && (
                      <p className="text-muted-foreground text-sm">
                        {t('payrollSettlement.readability.period')}:{' '}
                        {hrCalendarDate(item.window.startOn)} –{' '}
                        {hrCalendarDate(item.window.endOn)}
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (safeToNavigate()) setSelected(item);
                    }}
                  >
                    {text('pickerSelect')}
                  </Button>
                </div>
              ))}
              {pageHistory.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (safeToNavigate()) {
                      setSelected(null);
                      setFilter({ ...filter!, after: pageHistory.at(-1) });
                      setPageHistory(pageHistory.slice(0, -1));
                    }
                  }}
                >
                  {text('pickerPrevious')}
                </Button>
              )}
              {query.data.nextCursor && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (safeToNavigate()) {
                      setSelected(null);
                      setPageHistory([...pageHistory, filter!.after]);
                      setFilter({ ...filter!, after: query.data!.nextCursor! });
                    }
                  }}
                >
                  {text('pickerNext')}
                </Button>
              )}
            </div>
          )}
          {selected && (
            <ProjectSalaryAllocation
              key={selected.id + ':' + selected.version}
              ctx={{ companyId, userId }}
              payrollId={selected.id}
              payrollVersion={selected.version}
              refreshPayroll={() => {
                setSelected(null);
                void query.refetch();
              }}
              onAccessDenied={notifyDenied}
            />
          )}
        </div>
      )}
    </section>
  );
}
