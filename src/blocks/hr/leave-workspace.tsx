import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { ApiError, apiGet } from '@/lib/api-client';
import { WorkspaceHero, WorkspacePage } from '@/components/hr/workspace-visual';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import { ht } from './holiday-observances/common';
import { et } from './leave-entitlements/common';
import { leaveSignInReturnPath } from './leave-entitlements/navigation';
import { EntitlementOperations } from './leave-entitlements/use-entitlements';
import { Balances } from './leave-workspace/balances';
import { Calendar } from './leave-workspace/calendar';
import { fixedLeaveCapabilities } from './leave-workspace/capabilities';
import {
  Empty,
  ErrorNotice,
  Field,
  lt,
  selectClass,
} from './leave-workspace/common';
import { Configuration } from './leave-workspace/configuration';
import { Requests } from './leave-workspace/requests';
import {
  useLeaveCapabilities,
  useLeaveConfiguration,
} from './leave-workspace/use-leave-management';
import { useWorkLimitScope } from './work-limits/use-work-limits';
import { allowWorkspaceDraftNavigation } from './workspace/draft-navigation';
import { t } from './workspace/helpers';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
  membership: { role: string; personId: string | null } | null;
}

function CompanyLeaveWorkspace({
  companyId,
  userId,
  sessionId,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
}) {
  const discovery = useLeaveCapabilities(companyId, userId, sessionId);
  const capability =
    !discovery.isFetching && !discovery.error
      ? (discovery.data ?? fixedLeaveCapabilities)
      : fixedLeaveCapabilities;
  const configuration = useLeaveConfiguration(
    companyId,
    userId,
    sessionId,
    capability,
    !discovery.isFetching
  );
  useWorkLimitScope(userId, companyId);
  const [tab, setTab] = useState(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('view') === 'configuration'
      ? 'configuration'
      : 'requests'
  );
  if (discovery.isPending || discovery.isFetching)
    return <p role="status">{lt('loading')}</p>;
  if (discovery.error)
    return (
      <div className="space-y-3">
        <ErrorNotice error={discovery.error} />
        <Button variant="outline" onClick={() => void discovery.refetch()}>
          {lt('refresh')}
        </Button>
      </div>
    );
  if (
    (discovery.isFetching ||
      configuration.isPending ||
      configuration.isFetching) &&
    !configuration.data
  )
    return <p role="status">{lt('loading')}</p>;
  if (configuration.error && !configuration.data)
    return (
      <div className="space-y-3">
        <ErrorNotice error={configuration.error} />
        <Button variant="outline" onClick={() => void configuration.refetch()}>
          {lt('refresh')}
        </Button>
      </div>
    );
  const data = configuration.data;
  if (!data) return null;
  const selectedTab =
    tab === 'configuration' && !data.canManage ? 'requests' : tab;
  const tabs = [
    'requests',
    ...(data.personId || data.canManage ? ['balances'] : []),
    'calendar',
    ...(data.canManage ? ['configuration'] : []),
  ];
  return (
    <div className="space-y-6">
      {configuration.isFetching && <p role="status">{lt('loading')}</p>}
      {configuration.error && (
        <div className="space-y-3">
          <ErrorNotice error={configuration.error} />
          <Button
            variant="outline"
            onClick={() => void configuration.refetch()}
          >
            {lt('refresh')}
          </Button>
        </div>
      )}
      <nav
        className="flex flex-wrap gap-2 border-b pb-4"
        aria-label={lt('title')}
      >
        {tabs.map((value) => (
          <Button
            key={value}
            variant={selectedTab === value ? 'default' : 'outline'}
            aria-current={selectedTab === value ? 'page' : undefined}
            onClick={() => {
              if (value === selectedTab || allowWorkspaceDraftNavigation())
                setTab(value);
            }}
          >
            {lt(value)}
          </Button>
        ))}
        {(data.canManage || data.personId) && (
          <Link
            className={buttonVariants({ variant: 'outline' })}
            href={
              '/hr-leave-entitlements?companyId=' +
              encodeURIComponent(companyId)
            }
          >
            {et('title')}
          </Link>
        )}
        {(data.canManage || data.personId) && (
          <Link
            className={buttonVariants({ variant: 'outline' })}
            href={
              '/hr-holiday-observances?companyId=' +
              encodeURIComponent(companyId)
            }
          >
            {ht('title')}
          </Link>
        )}
      </nav>
      {selectedTab === 'requests' && (
        <Requests
          companyId={companyId}
          userId={userId}
          sessionId={sessionId}
          capability={capability}
          configuration={data}
        />
      )}
      {selectedTab === 'balances' && (
        <Balances
          companyId={companyId}
          userId={userId}
          sessionId={sessionId}
          capability={capability}
          configuration={data}
        />
      )}
      {selectedTab === 'calendar' && (
        <Calendar
          companyId={companyId}
          userId={userId}
          sessionId={sessionId}
          capability={capability}
          teamAccessReady={
            !configuration.isFetching && !configuration.error && data.canManage
          }
          configuration={data}
        />
      )}
      {selectedTab === 'configuration' && (
        <Configuration
          companyId={companyId}
          userId={userId}
          sessionId={sessionId}
          configuration={data}
        />
      )}
    </div>
  );
}

function LeaveFundingBoundary({
  companyId,
  userId,
  sessionId,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
}) {
  const discovery = useLeaveCapabilities(companyId, userId, sessionId);
  const capability =
    !discovery.isFetching && !discovery.error
      ? (discovery.data ?? fixedLeaveCapabilities)
      : fixedLeaveCapabilities;
  const config = useLeaveConfiguration(
      companyId,
      userId,
      sessionId,
      capability,
      !discovery.isFetching
    ),
    lost =
      config.error instanceof ApiError &&
      config.error.responseValidated &&
      [401, 403, 404].includes(config.error.httpStatus ?? 0);
  return (
    <EntitlementOperations
      ctx={{
        companyId,
        userId,
        sessionId,
        ...(capability.selectedFormat === 'roster-v2' && capability.roster.read
          ? { format: 'roster-v2' as const }
          : {}),
      }}
      canWrite={
        !discovery.isFetching &&
        !discovery.error &&
        !config.isFetching &&
        !config.error &&
        !!config.data &&
        (!!config.data.personId || config.data.canManage)
      }
      accessLost={lost}
      canAdjustLegacy={
        !discovery.isFetching &&
        !discovery.error &&
        !config.isFetching &&
        !config.error &&
        !!config.data?.canManage
      }
      onRecovered={() => {}}
    >
      <CompanyLeaveWorkspace
        companyId={companyId}
        userId={userId}
        sessionId={sessionId}
      />
    </EntitlementOperations>
  );
}

export function LeaveWorkspace() {
  const session = useSession();
  const userId =
    !session.isPending && !session.error ? session.data?.user.id : undefined;
  const sessionId = userId ? session.data?.session.id : undefined;
  const [companyId, setCompanyId] = useState('');
  const [locationSearch, setLocationSearch] = useState('');
  const [urlReady, setUrlReady] = useState(false);
  useEffect(() => {
    const search = window.location.search;
    setLocationSearch(search);
    setCompanyId(new URLSearchParams(search).get('companyId') || '');
    setUrlReady(true);
  }, []);
  const boot = useQuery({
    queryKey: ['leave-companies', userId, companyId, sessionId],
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
  return (
    <WorkspacePage>
      <div className="mx-auto max-w-6xl space-y-6">
        <Link
          href={
            '/hr' +
            (selected || companyId
              ? '?companyId=' + encodeURIComponent(selected || companyId)
              : '')
          }
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {t('face.back')}
        </Link>
        <WorkspaceHero
          kind="leave"
          title={lt('title')}
          description={lt('help')}
          action={<LocaleSelector variant="pill" />}
        />
        {session.isPending || !urlReady ? (
          <p role="status">{lt('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent(leaveSignInReturnPath('leave', locationSearch))
            }
            className={buttonVariants()}
          >
            {t('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{lt('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={t('face.company')}>
                <select
                  className={selectClass}
                  value={selected || ''}
                  disabled={boot.isFetching}
                  onChange={(event) => {
                    if (!allowWorkspaceDraftNavigation()) return;
                    setCompanyId(event.target.value);
                    const url = new URL(window.location.href);
                    url.searchParams.set('companyId', event.target.value);
                    window.history.replaceState(window.history.state, '', url);
                    setLocationSearch(url.search);
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{t('leave.noCompany')}</option>
                  )}
                  {boot.data?.companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <ErrorNotice error={boot.error} />
            {boot.isPending || boot.isFetching ? (
              <p role="status">{lt('loading')}</p>
            ) : boot.error ? (
              <Button variant="outline" onClick={() => void boot.refetch()}>
                {lt('refresh')}
              </Button>
            ) : !selected || !sessionId ? (
              <Empty kind="leave">{t('leave.noCompany')}</Empty>
            ) : (
              <LeaveFundingBoundary
                key={userId + ':' + selected + ':' + sessionId}
                companyId={selected}
                userId={userId}
                sessionId={sessionId}
              />
            )}
          </>
        )}
      </div>
    </WorkspacePage>
  );
}
