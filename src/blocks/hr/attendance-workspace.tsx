import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { WorkspaceHero, WorkspacePage } from '@/components/hr/workspace-visual';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  at,
  Empty,
  ErrorNotice,
  Field,
  selectClass,
} from './attendance-workspace/common';
import { CompanyAttendance } from './attendance-workspace/company';
import { useAttendanceAuthority } from './attendance-workspace/use-site-access';
import { useWorkLimitScope } from './work-limits/use-work-limits';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
  permissions: string[];
}
export function AttendanceWorkspace() {
  const session = useSession();
  const [companyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const userId =
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : session.data?.user.id;
  const bootKey = ['attendance-companies', userId, companyId];
  const boot = useQuery({
    queryKey: bootKey,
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
  const bootState = useAttendanceAuthority(boot, bootKey);
  const bootData = bootState.keepData ? boot.data : undefined;
  const selected = bootData?.company?.id;
  useWorkLimitScope(
    session.error && [401, 403].includes(session.error.status)
      ? undefined
      : userId,
    companyId || selected || ''
  );
  const suffix =
    selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '';
  const chooseCompany = (value: string) => {
    setCompanyId(value);
    const url = new URL(window.location.href);
    url.searchParams.set('companyId', value);
    window.history.replaceState(window.history.state, '', url);
  };
  return (
    <WorkspacePage>
      <div className="mx-auto max-w-7xl space-y-6">
        <Link
          href={'/hr' + suffix}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {at('back')}
        </Link>
        <WorkspaceHero
          kind="attendance"
          title={at('title')}
          description={at('help')}
          action={<LocaleSelector variant="pill" />}
        />
        {session.isPending && !userId ? (
          <p role="status">{at('loading')}</p>
        ) : !userId ? (
          <Link
            href={
              '/sign-in?callbackUrl=' +
              encodeURIComponent('/hr-attendance' + suffix)
            }
            className={buttonVariants()}
          >
            {at('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{at('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={at('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => chooseCompany(e.target.value)}
                >
                  {!bootData?.companies.length && (
                    <option value="">{at('noCompany')}</option>
                  )}
                  {bootData?.companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {session.error && (
              <ErrorNotice error={new Error(session.error.message)} />
            )}
            {boot.error && (
              <div className="space-y-3">
                <ErrorNotice error={boot.error} />
                <Button
                  variant="outline"
                  disabled={boot.isFetching}
                  onClick={() => void boot.refetch()}
                >
                  {at('refresh')}
                </Button>
              </div>
            )}
            {boot.isFetching && !bootData ? (
              <p role="status">{at('loading')}</p>
            ) : boot.error && !bootData ? null : !selected ? (
              <Empty kind="attendance">{at('noCompany')}</Empty>
            ) : (
              <CompanyAttendance
                key={userId + ':' + selected}
                ctx={{ userId, companyId: selected }}
                authorityLocked={
                  bootState.locked || session.isPending || !!session.error
                }
                canManageSiteAccess={
                  bootData?.permissions.includes('attendance.sites.manage') ===
                  true
                }
              />
            )}
          </>
        )}
      </div>
    </WorkspacePage>
  );
}
