import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ClipboardList } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import { Empty, Field, QueryBody, rt, selectClass } from './roster/common';
import { CompanyRoster } from './roster/company';
import { useWorkLimitScope } from './work-limits/use-work-limits';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
const initialParam = (key: string) =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(key) || '';
export function RosterWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const [companyId, setCompanyId] = useState(() => initialParam('companyId'));
  const [planId, setPlanId] = useState(() => initialParam('planId'));
  const boot = useQuery({
    queryKey: ['roster-companies', userId, companyId],
    queryFn: ({ signal }) =>
      apiGet<Boot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal }
      ),
    enabled: !!userId,
    gcTime: 0,
    retry: false,
  });
  const selected = boot.data?.company?.id;
  useWorkLimitScope(userId, companyId || selected || '');
  const identity = useRef('');
  identity.current = `${userId || ''}:${selected || ''}`;
  const replace = (company: string, plan: string) => {
    const url = new URL(window.location.href);
    if (company) url.searchParams.set('companyId', company);
    else url.searchParams.delete('companyId');
    if (plan) url.searchParams.set('planId', plan);
    else url.searchParams.delete('planId');
    window.history.replaceState(window.history.state, '', url);
  };
  const suffix =
    selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '';
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <Link
          href={'/hr' + suffix}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {rt('back')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <ClipboardList />
            {rt('title')}
          </h1>
          <p className="text-muted-foreground mt-2 max-w-4xl leading-7">
            {rt('help')}
          </p>
        </header>
        {session.isPending ? (
          <p role="status">{rt('loading')}</p>
        ) : !userId ? (
          <Link
            className={buttonVariants()}
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(
                '/hr-roster' +
                  suffix +
                  (planId
                    ? (suffix ? '&' : '?') +
                      'planId=' +
                      encodeURIComponent(planId)
                    : '')
              )
            }
          >
            {rt('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{rt('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={rt('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(event) => {
                    setCompanyId(event.target.value);
                    setPlanId('');
                    replace(event.target.value, '');
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{rt('noCompany')}</option>
                  )}
                  {boot.data?.companies.map((company) => (
                    <option value={company.id} key={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <QueryBody query={boot}>
              {(data) =>
                !data.company ? (
                  <Empty>{rt('noCompany')}</Empty>
                ) : (
                  <CompanyRoster
                    key={userId + ':' + data.company.id}
                    ctx={{ userId, companyId: data.company.id }}
                    planId={planId}
                    onPlan={(id) => {
                      if (identity.current !== `${userId}:${data.company!.id}`)
                        return;
                      setPlanId(id);
                      replace(data.company!.id, id);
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
