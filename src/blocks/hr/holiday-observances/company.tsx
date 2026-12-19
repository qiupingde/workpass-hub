import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { HolidayObservanceConfiguration } from '@/config/hr/holiday-observances';
import { ApiError } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';

import { Empty, ht, Notice, QueryBody } from './common';
import { ObservanceDetail } from './detail';
import { ObservanceEditor } from './editor';
import { ObservanceList, OwnHolidayDays } from './list';
import {
  HolidayOperations,
  useHolidayQuery,
  type HolidayContext,
} from './use-holidays';

export interface HolidaySelection {
  view: string;
  id: string;
}
export function CompanyHolidays({
  ctx,
  initial,
  onSelection,
}: {
  ctx: HolidayContext;
  initial: HolidaySelection;
  onSelection: (v: HolidaySelection) => void;
}) {
  const q = useHolidayQuery<HolidayObservanceConfiguration>(
      ctx,
      'configuration'
    ),
    [selection, setSelection] = useState(initial),
    [generation, setGeneration] = useState(0);
  const open = (view: string, id = '') => {
    const next = { view, id };
    setSelection(next);
    setGeneration((v) => v + 1);
    onSelection(next);
  };
  const active = !!q.data && !q.error && !q.isFetching,
    lost =
      q.error instanceof ApiError &&
      q.error.responseValidated &&
      [401, 403, 404].includes(q.error.httpStatus ?? 0);
  return (
    <HolidayOperations
      ctx={ctx}
      canWrite={active && !!q.data?.canManage}
      accessLost={lost}
      onRecovered={(_a, r) => open('detail', r.id)}
    >
      <QueryBody query={q}>
        {(config) =>
          !config.canManage && !config.canReadOwn ? (
            <Empty>{ht('notAllowed')}</Empty>
          ) : (
            <div className="space-y-5">
              <nav className="flex flex-wrap gap-3" aria-label={ht('title')}>
                <Button
                  variant={selection.view === 'list' ? 'secondary' : 'outline'}
                  onClick={() => open('list')}
                >
                  {ht('list')}
                </Button>
                {config.canReadOwn && (
                  <Button
                    variant={
                      selection.view === 'days' ? 'secondary' : 'outline'
                    }
                    onClick={() => open('days')}
                  >
                    {ht('myDays')}
                  </Button>
                )}
                {config.canManage && (
                  <>
                    <Button onClick={() => open('new')}>
                      {ht('newTitle')}
                    </Button>
                    <Link
                      className={buttonVariants({ variant: 'outline' })}
                      href={
                        '/hr-leave?' +
                        new URLSearchParams({
                          companyId: ctx.companyId,
                          view: 'configuration',
                          section: 'workCalendar',
                        })
                      }
                    >
                      {ht('companyCalendar')}
                    </Link>
                  </>
                )}
                <Button variant="outline" onClick={() => void q.refetch()}>
                  {ht('refresh')}
                </Button>
              </nav>
              <p>{config.timezone}</p>
              <Notice>
                {config.componentRule.configured
                  ? ht('componentConfigured') + ' ' + config.componentRule.key
                  : ht('componentUnconfigured')}
              </Notice>
              {selection.view === 'new' ? (
                config.canManage ? (
                  <ObservanceEditor ctx={ctx} onCancel={() => open('list')} />
                ) : (
                  <Empty>{ht('notAllowed')}</Empty>
                )
              ) : selection.view === 'detail' && selection.id ? (
                <ObservanceDetail
                  key={selection.id + ':' + generation}
                  ctx={ctx}
                  id={selection.id}
                  canManage={config.canManage}
                  open={(id) => open('detail', id)}
                />
              ) : selection.view === 'days' && config.canReadOwn ? (
                <OwnHolidayDays ctx={ctx} timeZone={config.timezone} />
              ) : (
                <ObservanceList
                  key={config.canManage + ':' + config.personId}
                  ctx={ctx}
                  config={config}
                  open={(id) => open('detail', id)}
                />
              )}
            </div>
          )
        }
      </QueryBody>
    </HolidayOperations>
  );
}
