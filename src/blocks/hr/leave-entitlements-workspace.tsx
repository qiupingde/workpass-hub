import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Calculator } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  Empty,
  et,
  Field,
  QueryBody,
  selectClass,
} from './leave-entitlements/common';
import {
  CompanyEntitlements,
  type EntitlementSelection,
} from './leave-entitlements/company';
import { leaveSignInReturnPath } from './leave-entitlements/navigation';
import { useLeaveCapabilities } from './leave-workspace/use-leave-management';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
function initialSelection(search: string): EntitlementSelection {
  const params = new URLSearchParams(search);
  const param = (key: string) => params.get(key) || '';
  for (const [key, view] of [
    ['accountId', 'account'],
    ['lotId', 'lot'],
    ['revocationId', 'revocation'],
    ['requestId', 'requestRevocation'],
    ['leaveId', 'leave'],
  ] as const)
    if (param(key))
      return { view, id: param(key), personId: param('personId') || undefined };
  return { view: 'accounts', id: '', personId: param('personId') || undefined };
}
function EntitlementCapabilityBoundary({
  userId,
  companyId,
  sessionId,
  initial,
  onSelection,
}: {
  userId: string;
  companyId: string;
  sessionId: string;
  initial: EntitlementSelection;
  onSelection: (value: EntitlementSelection) => void;
}) {
  const discovery = useLeaveCapabilities(companyId, userId, sessionId);
  if (discovery.isPending || discovery.isFetching)
    return <p role="status">{et('loading')}</p>;
  return (
    <QueryBody query={discovery}>
      {(capability) => (
        <CompanyEntitlements
          key={
            userId +
            ':' +
            companyId +
            ':' +
            sessionId +
            ':' +
            capability.selectedFormat
          }
          ctx={{
            userId,
            companyId,
            sessionId,
            rosterRevocationReview: capability.roster.revocationReview,
            ...(capability.selectedFormat === 'roster-v2' &&
            capability.roster.read
              ? { format: 'roster-v2' as const }
              : {}),
          }}
          initial={initial}
          onSelection={onSelection}
        />
      )}
    </QueryBody>
  );
}
export function LeaveEntitlementsWorkspace() {
  const session = useSession();
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const sessionId = userId ? session.data?.session.id : undefined;
  const [companyId, setCompanyId] = useState(''),
    [initial, setInitial] = useState<EntitlementSelection>({
      view: 'accounts',
      id: '',
    }),
    [locationSearch, setLocationSearch] = useState(''),
    [urlReady, setUrlReady] = useState(false);
  useEffect(() => {
    const search = window.location.search;
    setLocationSearch(search);
    setCompanyId(new URLSearchParams(search).get('companyId') || '');
    setInitial(initialSelection(search));
    setUrlReady(true);
  }, []);
  const boot = useQuery({
    queryKey: ['entitlement-companies', userId, companyId, sessionId],
    queryFn: ({ signal }) =>
      apiGet<Boot>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : ''),
        { signal }
      ),
    enabled: urlReady && !!userId && !!sessionId,
    retry: false,
    gcTime: 0,
  });
  const selected = boot.data?.company?.id;
  const identity = useRef('');
  identity.current =
    (userId ?? '') +
    ':' +
    (companyId || selected || '') +
    ':' +
    (sessionId ?? '');
  const suffix =
    selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '';
  const replace = (company: string, selection: EntitlementSelection) => {
    const u = new URL(window.location.href);
    u.searchParams.set('companyId', company);
    for (const k of [
      'accountId',
      'lotId',
      'revocationId',
      'requestId',
      'personId',
      'leaveId',
    ])
      u.searchParams.delete(k);
    const key = (
      {
        account: 'accountId',
        lot: 'lotId',
        revocation: 'revocationId',
        requestRevocation: 'requestId',
        leave: 'leaveId',
      } as Record<string, string>
    )[selection.view];
    if (selection.id && key) u.searchParams.set(key, selection.id);
    if (selection.personId) u.searchParams.set('personId', selection.personId);
    window.history.replaceState(window.history.state, '', u);
    setLocationSearch(u.search);
  };
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <Link
          href={'/hr' + suffix}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {et('back')}
        </Link>
        <header>
          <LocaleSelector variant="pill" className="float-right" />
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <Calculator />
            {et('title')}
          </h1>
          <p className="text-muted-foreground mt-2">{et('help')}</p>
        </header>
        {session.isPending || !urlReady ? (
          <p role="status">{et('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(
                leaveSignInReturnPath('entitlements', locationSearch)
              )
            }
            className={buttonVariants()}
          >
            {et('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{et('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={et('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    setInitial({ view: 'accounts', id: '' });
                    replace(e.target.value, { view: 'accounts', id: '' });
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{et('noCompany')}</option>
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
                  <Empty>{et('noCompany')}</Empty>
                ) : sessionId ? (
                  <EntitlementCapabilityBoundary
                    key={userId + ':' + data.company.id + ':' + sessionId}
                    userId={userId}
                    companyId={data.company.id}
                    sessionId={sessionId}
                    initial={initial}
                    onSelection={(v) => {
                      if (
                        identity.current ===
                        userId + ':' + data.company!.id + ':' + sessionId
                      )
                        replace(data.company!.id, v);
                    }}
                  />
                ) : (
                  <p role="status">{et('loading')}</p>
                )
              }
            </QueryBody>
          </>
        )}
      </div>
    </main>
  );
}
