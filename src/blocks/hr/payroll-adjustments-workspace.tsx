import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileDiff } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  at,
  Empty,
  Field,
  QueryBody,
  selectClass,
} from './payroll-adjustments/common';
import {
  CompanyAdjustments,
  type AdjustmentSelection,
} from './payroll-adjustments/company';
import {
  payrollSettlementReturnPath,
  payrollSignInReturnPath,
} from './payroll-adjustments/navigation';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
const param = (key: string) =>
  typeof window === 'undefined'
    ? ''
    : new URLSearchParams(window.location.search).get(key) || '';
function initialSelection(): AdjustmentSelection {
  return {
    view:
      param('leaveSource') || param('leaveRequestId')
        ? 'leave-source'
        : param('id')
          ? 'detail'
          : param('originalPayrollId')
            ? 'new'
            : 'list',
    id: param('leaveSourceId') || param('id'),
    originalPayrollId: param('originalPayrollId'),
    scope: param('scope') === 'mine' ? 'mine' : undefined,
  };
}

export function PayrollAdjustmentsWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const [companyId, setCompanyId] = useState(() => param('companyId'));
  const [initial, setInitial] = useState(initialSelection);
  const [currentScope, setCurrentScope] = useState<'mine' | undefined>(() =>
    param('scope') === 'mine' ? 'mine' : undefined
  );
  const boot = useQuery({
    queryKey: ['adjustment-companies', userId, companyId],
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
  const replace = (company: string, selection: AdjustmentSelection) => {
    setCurrentScope(selection.scope === 'mine' ? 'mine' : undefined);
    const url = new URL(window.location.href);
    url.searchParams.set('companyId', company);
    for (const key of [
      'id',
      'originalPayrollId',
      'scope',
      'leaveSource',
      'leaveSourceId',
      'leaveRequestId',
    ])
      url.searchParams.delete(key);
    if (selection.scope) url.searchParams.set('scope', selection.scope);
    if (selection.view === 'detail' && selection.id)
      url.searchParams.set('id', selection.id);
    if (selection.view === 'leave-source') {
      url.searchParams.set('leaveSource', '1');
      if (selection.id) url.searchParams.set('leaveSourceId', selection.id);
    }
    if (selection.view === 'new' && selection.originalPayrollId)
      url.searchParams.set('originalPayrollId', selection.originalPayrollId);
    window.history.replaceState(window.history.state, '', url);
  };
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <Link
          href={payrollSettlementReturnPath(
            selected || companyId,
            currentScope
          )}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {at('backToPayroll')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <FileDiff />
            {at('title')}
          </h1>
          <p className="text-muted-foreground mt-2">{at('help')}</p>
        </header>
        {session.isPending ? (
          <p role="status">{at('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(
                payrollSignInReturnPath(
                  'adjustments',
                  typeof window === 'undefined'
                    ? suffix
                    : window.location.search
                )
              )
            }
            className={buttonVariants()}
          >
            {at('signIn')}
          </Link>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={at('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    const selection: AdjustmentSelection = {
                      view: 'list',
                      id: '',
                      originalPayrollId: '',
                      scope: currentScope,
                    };
                    setCompanyId(e.target.value);
                    setInitial(selection);
                    replace(e.target.value, selection);
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{at('noCompany')}</option>
                  )}
                  {boot.data?.companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <QueryBody query={boot}>
              {(data) =>
                !data.company ? (
                  <Empty>{at('noCompany')}</Empty>
                ) : (
                  <CompanyAdjustments
                    key={userId + ':' + data.company.id}
                    ctx={{ userId, companyId: data.company.id }}
                    initial={initial}
                    onSelection={(selection) => {
                      if (identity.current === userId + ':' + data.company!.id)
                        replace(data.company!.id, selection);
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
