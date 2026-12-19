import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Calculator } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  Empty,
  Field,
  pt,
  QueryBody,
  selectClass,
} from './roster-planning/common';
import {
  CompanyRosterPlanning,
  type PlanningSelection,
} from './roster-planning/company';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
const param = (key: string) =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(key) || '';
function initialSelection(): PlanningSelection {
  if (param('runId')) return { view: 'run', id: param('runId') };
  if (param('publishedRunId'))
    return {
      view: 'published',
      id: param('publishedRunId'),
      personId: param('personId'),
    };
  return { view: 'runs', id: '' };
}
export function RosterPlanningWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const [companyId, setCompanyId] = useState(() => param('companyId')),
    [initial, setInitial] = useState(initialSelection);
  const boot = useQuery({
    queryKey: ['planning-companies', userId, companyId],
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
  const identity = useRef('');
  identity.current = (userId ?? '') + ':' + (companyId || selected || '');
  const suffix =
    selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '';
  const replace = (company: string, selection: PlanningSelection) => {
    const u = new URL(window.location.href);
    u.searchParams.set('companyId', company);
    for (const k of ['runId', 'publishedRunId', 'personId'])
      u.searchParams.delete(k);
    if (selection.id && selection.view === 'run')
      u.searchParams.set('runId', selection.id);
    if (selection.id && selection.view === 'published')
      u.searchParams.set('publishedRunId', selection.id);
    if (selection.personId) u.searchParams.set('personId', selection.personId);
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
          {pt('back')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <Calculator />
            {pt('title')}
          </h1>
          <p className="text-muted-foreground mt-2">{pt('help')}</p>
        </header>
        {session.isPending ? (
          <p role="status">{pt('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent('/hr-roster-planning' + suffix)
            }
            className={buttonVariants()}
          >
            {pt('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{pt('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={pt('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    setInitial({ view: 'runs', id: '' });
                    replace(e.target.value, { view: 'runs', id: '' });
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{pt('noCompany')}</option>
                  )}
                  {boot.data?.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <QueryBody query={boot}>
              {(data) =>
                !data.company ? (
                  <Empty>{pt('noCompany')}</Empty>
                ) : (
                  <CompanyRosterPlanning
                    key={userId + ':' + data.company.id}
                    ctx={{ userId, companyId: data.company.id }}
                    initial={initial}
                    onSelection={(v) => {
                      if (identity.current === userId + ':' + data.company!.id)
                        replace(data.company!.id, v);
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
