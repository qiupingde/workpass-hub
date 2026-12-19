import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ClipboardList } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  bt,
  Empty,
  Field,
  QueryBody,
  selectClass,
} from './time-batches/common';
import { CompanyBatches } from './time-batches/company';
import { useWorkLimitScope } from './work-limits/use-work-limits';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
const initialParam = (key: string) =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(key) || '';
export function TimeBatchesWorkspace() {
  const session = useSession();
  const userId = session.data?.user.id;
  const [companyId, setCompanyId] = useState(() => initialParam('companyId'));
  const [batchId, setBatchId] = useState(() => initialParam('batchId'));
  const boot = useQuery({
    queryKey: ['time-batch-companies', userId, companyId],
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
  useWorkLimitScope(
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : userId,
    companyId || selected || ''
  );
  const identity = useRef('');
  identity.current = `${userId || ''}:${selected || ''}`;
  const replace = (company: string, batch: string) => {
    const url = new URL(window.location.href);
    if (company) url.searchParams.set('companyId', company);
    else url.searchParams.delete('companyId');
    if (batch) url.searchParams.set('batchId', batch);
    else url.searchParams.delete('batchId');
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
          {bt('back')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <ClipboardList />
            {bt('title')}
          </h1>
          <p className="text-muted-foreground mt-2 max-w-4xl leading-7">
            {bt('help')}
          </p>
        </header>
        {session.isPending ? (
          <p role="status">{bt('loading')}</p>
        ) : !userId ? (
          <Link
            className={buttonVariants()}
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(
                '/hr-time-batches' +
                  suffix +
                  (batchId
                    ? (suffix ? '&' : '?') +
                      'batchId=' +
                      encodeURIComponent(batchId)
                    : '')
              )
            }
          >
            {bt('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{bt('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={bt('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(event) => {
                    setCompanyId(event.target.value);
                    setBatchId('');
                    replace(event.target.value, '');
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{bt('noCompany')}</option>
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
                  <Empty>{bt('noCompany')}</Empty>
                ) : (
                  <CompanyBatches
                    key={userId + ':' + data.company.id}
                    ctx={{ userId, companyId: data.company.id }}
                    batchId={batchId}
                    onBatch={(id) => {
                      if (identity.current !== `${userId}:${data.company!.id}`)
                        return;
                      setBatchId(id);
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
