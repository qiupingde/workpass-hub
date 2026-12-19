import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Timer } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import { Empty, Field, QueryBody, selectClass, wt } from './work-limits/common';
import {
  CompanyWorkLimits,
  type WorkLimitSelection,
} from './work-limits/company';
import { useWorkLimitScope } from './work-limits/use-work-limits';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
const param = (key: string) =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(key) || '';
function initialSelection(): WorkLimitSelection {
  if (param('exceptionId'))
    return { view: 'exception', id: param('exceptionId') };
  if (param('evaluationId'))
    return { view: 'evaluation', id: param('evaluationId') };
  return { view: 'usage', id: param('timesheetId') };
}
export function WorkLimitsWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const [companyId, setCompanyId] = useState(() => param('companyId')),
    [initial, setInitial] = useState(initialSelection);
  const boot = useQuery({
    queryKey: ['work-limit-companies', userId, companyId],
    queryFn: ({ signal }) =>
      apiGet<Boot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal }
      ),
    enabled: !!userId,
    retry: false,
    gcTime: 0,
  });
  const selected = boot.data?.company?.id;
  useWorkLimitScope(userId, companyId || selected || '');
  const identity = useRef('');
  identity.current = (userId || '') + ':' + (companyId || selected || '');
  const suffix =
    selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '';
  const replace = (company: string, selection: WorkLimitSelection) => {
    const u = new URL(window.location.href);
    u.searchParams.set('companyId', company);
    for (const k of ['exceptionId', 'evaluationId', 'timesheetId'])
      u.searchParams.delete(k);
    if (selection.id) {
      const key =
        selection.view === 'exception'
          ? 'exceptionId'
          : selection.view === 'evaluation'
            ? 'evaluationId'
            : selection.view === 'usage'
              ? 'timesheetId'
              : '';
      if (key) u.searchParams.set(key, selection.id);
    }
    window.history.replaceState(window.history.state, '', u);
  };
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <Link
          href={'/hr' + suffix}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {wt('back')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <Timer />
            {wt('title')}
          </h1>
          <p className="text-muted-foreground mt-2">{wt('help')}</p>
        </header>
        {session.isPending ? (
          <p role="status">{wt('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent('/hr-work-limits' + suffix)
            }
            className={buttonVariants()}
          >
            {wt('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{wt('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={wt('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    setInitial({ view: 'usage', id: '' });
                    replace(e.target.value, { view: 'usage', id: '' });
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{wt('noCompany')}</option>
                  )}
                  {boot.data?.companies.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <QueryBody query={boot}>
              {(data) =>
                !data.company ? (
                  <Empty>{wt('noCompany')}</Empty>
                ) : (
                  <CompanyWorkLimits
                    key={userId + ':' + data.company.id}
                    ctx={{ userId, companyId: data.company.id }}
                    initial={initial}
                    onSelection={(next) => {
                      if (identity.current === userId + ':' + data.company!.id)
                        replace(data.company!.id, next);
                    }}
                  />
                )
              }
            </QueryBody>
          </>
        )}
      </div>
    </main>
  );
}
