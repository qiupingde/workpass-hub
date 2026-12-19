import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  Empty,
  Field,
  ht,
  QueryBody,
  selectClass,
} from './holiday-observances/common';
import {
  CompanyHolidays,
  type HolidaySelection,
} from './holiday-observances/company';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
const param = (key: string) =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(key) || '';
function initialSelection(): HolidaySelection {
  return { view: param('id') ? 'detail' : 'list', id: param('id') };
}
export function HolidayObservancesWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const [companyId, setCompanyId] = useState(() => param('companyId')),
    [initial, setInitial] = useState(initialSelection);
  const boot = useQuery({
    queryKey: ['holiday-companies', userId, companyId],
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
  const replace = (company: string, selection: HolidaySelection) => {
    const u = new URL(window.location.href);
    u.searchParams.set('companyId', company);
    u.searchParams.delete('id');
    if (selection.view === 'detail' && selection.id)
      u.searchParams.set('id', selection.id);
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
          {ht('back')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <CalendarDays />
            {ht('title')}
          </h1>
          <p className="text-muted-foreground mt-2">{ht('help')}</p>
        </header>
        {session.isPending ? (
          <p role="status">{ht('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent('/hr-holiday-observances' + suffix)
            }
            className={buttonVariants()}
          >
            {ht('signIn')}
          </Link>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={ht('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    setInitial({ view: 'list', id: '' });
                    replace(e.target.value, { view: 'list', id: '' });
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{ht('noCompany')}</option>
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
                  <Empty>{ht('noCompany')}</Empty>
                ) : (
                  <CompanyHolidays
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
