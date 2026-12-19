import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { WorkspaceHero, WorkspacePage } from '@/components/hr/workspace-visual';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import { payrollSignInReturnPath } from './payroll-adjustments/navigation';
import {
  Empty,
  Field,
  pt,
  QueryBody,
  selectClass,
} from './payroll-settlement/common';
import {
  CompanyPayroll,
  type PayrollSelection,
} from './payroll-settlement/company';
import { PaymentReviewProvider } from './payroll-settlement/payment-review-candidate';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
function initialSelection(params: URLSearchParams): PayrollSelection {
  return {
    view: params.get('id') ? 'detail' : 'list',
    id: params.get('id') || '',
    scope: params.get('scope') === 'mine' ? 'mine' : undefined,
  };
}
export function PayrollSettlementWorkspace() {
  const search = useRouterState({ select: (s) => s.location.searchStr });
  const initialParams = new URLSearchParams(search);
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const sessionId = userId ? session.data?.session.id : undefined;
  const [companyId, setCompanyId] = useState(
      () => initialParams.get('companyId') || ''
    ),
    [initial, setInitial] = useState(() => initialSelection(initialParams));
  const [detailMode, setDetailMode] = useState(
    () => initialSelection(initialParams).view === 'detail'
  );
  const boot = useQuery({
    queryKey: ['holiday-companies', userId, sessionId, companyId],
    queryFn: ({ signal }) =>
      apiGet<Boot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal }
      ),
    enabled: !!userId && !!sessionId,
    retry: false,
    gcTime: 0,
  });
  const selected = boot.data?.company?.id;
  const identity = useRef('');
  identity.current =
    (userId ?? '') +
    ':' +
    (sessionId ?? '') +
    ':' +
    (companyId || selected || '');
  const suffix =
    selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '';
  const replace = (company: string, selection: PayrollSelection) => {
    setDetailMode(selection.view === 'detail');
    const u = new URL(window.location.href);
    u.searchParams.set('companyId', company);
    u.searchParams.delete('id');
    if (selection.scope) u.searchParams.set('scope', selection.scope);
    else u.searchParams.delete('scope');
    if (selection.view === 'detail' && selection.id)
      u.searchParams.set('id', selection.id);
    window.history.replaceState(window.history.state, '', u);
  };
  return (
    <WorkspacePage>
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={'/hr' + suffix}
            className={buttonVariants({ variant: 'ghost' })}
          >
            <ArrowLeft />
            {pt('back')}
          </Link>
          {detailMode && <LocaleSelector variant="pill" />}
        </div>
        {detailMode ? (
          <h1 className="sr-only">{pt('title')}</h1>
        ) : (
          <WorkspaceHero
            kind="payroll"
            title={pt('title')}
            description={pt('help')}
            action={<LocaleSelector variant="pill" />}
          />
        )}
        {session.isPending ? (
          <p role="status">{pt('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(
                payrollSignInReturnPath(
                  'settlement',
                  typeof window === 'undefined'
                    ? suffix
                    : window.location.search
                )
              )
            }
            className={buttonVariants()}
          >
            {pt('signIn')}
          </Link>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={pt('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    identity.current =
                      userId + ':' + (sessionId ?? '') + ':' + e.target.value;
                    setCompanyId(e.target.value);
                    setInitial({ view: 'list', id: '' });
                    replace(e.target.value, { view: 'list', id: '' });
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
                !data.company || !sessionId ? (
                  <Empty kind="payroll">{pt('noCompany')}</Empty>
                ) : (
                  <PaymentReviewProvider
                    key={userId + ':' + sessionId + ':' + data.company.id}
                    identity={{ userId, sessionId, companyId: data.company.id }}
                    isCurrent={() =>
                      identity.current ===
                      userId + ':' + sessionId + ':' + data.company!.id
                    }
                  >
                    <CompanyPayroll
                      ctx={{ userId, companyId: data.company.id }}
                      initial={initial}
                      onSelection={(v) => {
                        if (
                          identity.current ===
                          userId + ':' + sessionId + ':' + data.company!.id
                        )
                          replace(data.company!.id, v);
                      }}
                    />
                  </PaymentReviewProvider>
                )
              }
            </QueryBody>
          </>
        )}
      </div>
    </WorkspacePage>
  );
}
