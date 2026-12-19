import { useState } from 'react';
import { Building2, RefreshCw } from 'lucide-react';
import { useTheme } from 'next-themes';

import { useSession } from '@/core/auth/client';
import { tDynamic } from '@/core/i18n/dynamic';
import { Link, useRouter } from '@/core/i18n/navigation';
import { intlLocale } from '@/config/locale';
import { ApiError } from '@/lib/api-client';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';

import { Busy, ErrorNotice, hr, Section, selectClass, tt } from './common';
import { OrganizationEditor } from './organization-editor';
import { PayrollClaimSetting } from './payroll-claim-setting';
import { ProjectCostCatalog } from './project-cost-catalog';
import { RolePolicies } from './role-editor';
import { TemplateWizard } from './template-wizard';
import { useTemplates } from './use-templates';

function TemplateContent({
  userId,
  sessionId,
  companyId,
  onCompanyCreated,
}: {
  userId: string;
  sessionId: string;
  companyId?: string;
  onCompanyCreated: (id: string) => void;
}) {
  const query = useTemplates(userId, companyId);
  const data = query.data;
  const permissions = data?.permissions ?? [];
  // Keep mounted drafts during a failed background refresh. An access failure
  // removes cached company content; a transient failure keeps it visible but
  // disables editing until a successful refresh restores current authority.
  const accessDenied =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.httpStatus ?? 0);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {data?.company && !accessDenied && (
            <h2 className="text-xl font-semibold break-words">
              {data.company.name}
            </h2>
          )}
          <p className="text-muted-foreground text-sm">{tt('description')}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw
            aria-hidden="true"
            className={query.isFetching ? 'animate-spin' : ''}
          />
          {hr('refresh')}
        </Button>
      </div>
      <ErrorNotice error={query.error} />
      {query.isPending && <Busy />}
      {data && !accessDenied && (
        <fieldset
          className="min-w-0 space-y-6"
          disabled={!!query.error}
          aria-label={tt('title')}
        >
          {(!companyId || permissions.includes('tenant.templates.manage')) && (
            <TemplateWizard
              userId={userId}
              companyId={companyId}
              companyVersion={data.company?.version}
              catalog={data.catalog}
              onCompanyCreated={onCompanyCreated}
            />
          )}
          {companyId && permissions.includes('tenant.roles.manage') && (
            <RolePolicies
              userId={userId}
              companyId={companyId}
              policies={data.rolePolicies ?? []}
            />
          )}
          {companyId &&
            data.role === 'admin' &&
            permissions.includes('tenant.roles.manage') && (
              <PayrollClaimSetting
                key={`${userId}:${sessionId}:${companyId}`}
                userId={userId}
                sessionId={sessionId}
                companyId={companyId}
              />
            )}
          {companyId && permissions.includes('organization.manage') && (
            <OrganizationEditor
              userId={userId}
              companyId={companyId}
              data={data}
            />
          )}
          {companyId && permissions.includes('organization.manage') && (
            <ProjectCostCatalog
              key={`${userId}:${sessionId}:${companyId}`}
              userId={userId}
              sessionId={sessionId}
              companyId={companyId}
            />
          )}
          {companyId && (
            <Section
              title={tt('next_steps')}
              description={tt('next_steps_help')}
            >
              <div className="grid gap-3 md:grid-cols-3">
                {[
                  {
                    permission: 'leave.manage',
                    path: '/hr-leave',
                    title: hr('leave.title'),
                    help: tt('next_leave'),
                  },
                  {
                    permission: 'schedule.manage',
                    path: '/hr-scheduling',
                    title: hr('scheduling.title'),
                    help: tt('next_calendar'),
                  },
                  {
                    permission: 'attendance.manage',
                    path: '/hr-attendance',
                    title: hr('attendance.title'),
                    help: tt('next_attendance'),
                  },
                ]
                  .filter((item) => permissions.includes(item.permission))
                  .map((item) => (
                    <div
                      key={item.path}
                      className="space-y-2 rounded-xl border p-4"
                    >
                      <Link
                        href={
                          item.path +
                          '?companyId=' +
                          encodeURIComponent(companyId)
                        }
                        className="text-primary font-medium underline underline-offset-4"
                      >
                        {item.title}
                      </Link>
                      <p className="text-muted-foreground text-sm leading-6">
                        {item.help}
                      </p>
                    </div>
                  ))}
              </div>
            </Section>
          )}
          {companyId && !!data.applications?.length && (
            <Section title={tt('history')} description={tt('history_help')}>
              <ul className="divide-border divide-y">
                {data.applications.map((application) => (
                  <li
                    key={application.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <span>
                      {tDynamic(
                        data.catalog.find(
                          (template) => template.id === application.templateId
                        )?.nameKey ?? 'hr.tenant_templates.saved_template'
                      )}{' '}
                      · {tt('version')} {application.templateVersion}
                    </span>
                    <time
                      dateTime={new Date(application.createdAt).toISOString()}
                      className="text-muted-foreground"
                    >
                      {displayDateTimeFormat(intlLocale(getLocale()), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: 'Asia/Singapore',
                      }).format(application.createdAt)}
                    </time>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {companyId && (
            <Link
              className={buttonVariants({ variant: 'outline' })}
              href={'/hr?companyId=' + encodeURIComponent(companyId)}
            >
              {tt('open_workspace')}
            </Link>
          )}
        </fieldset>
      )}
    </div>
  );
}

export function TenantTemplatesWorkspace({
  companyId,
  onCompanyCreated,
}: {
  companyId?: string;
  onCompanyCreated?: (id: string) => void;
}) {
  const session = useSession();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [createdId, setCreatedId] = useState<string>();
  const selectedCompanyId = companyId || createdId;
  const callbackPath =
    '/hr/setup' +
    (companyId ? '?companyId=' + encodeURIComponent(companyId) : '');
  return (
    <main className="bg-background text-foreground min-h-screen p-4 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex items-center gap-3 text-2xl font-semibold">
              <Building2
                aria-hidden="true"
                className="text-primary size-6 shrink-0"
              />
              <span>{tt('title')}</span>
            </h1>
            <Link
              href="/hr"
              className="text-primary mt-2 inline-block text-sm underline underline-offset-4"
            >
              {tt('back_to_workspace')}
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LocaleSelector variant="pill" />
            <label className="sr-only" htmlFor="tenant-setup-theme">
              {tt('appearance')}
            </label>
            <select
              id="tenant-setup-theme"
              className={selectClass + ' w-auto'}
              value={theme ?? 'system'}
              onChange={(event) => setTheme(event.target.value)}
            >
              {['system', 'light', 'dark'].map((value) => (
                <option key={value} value={value}>
                  {tDynamic('common.nav.theme_' + value)}
                </option>
              ))}
            </select>
          </div>
        </header>
        {session.isPending ? (
          <Busy />
        ) : !session.data?.user ? (
          <Section title={tt('sign_in_title')} description={tt('sign_in_help')}>
            <Link
              href={'/sign-in?callbackUrl=' + encodeURIComponent(callbackPath)}
              className={buttonVariants()}
            >
              {hr('signIn')}
            </Link>
          </Section>
        ) : (
          <>
            {createdId && (
              <p
                role="status"
                className="border-primary/30 bg-primary/5 text-primary rounded-xl border p-4 text-sm"
              >
                {tt('created')}
              </p>
            )}
            <TemplateContent
              key={
                session.data.user.id +
                ':' +
                session.data.session.id +
                ':' +
                (selectedCompanyId ?? 'new')
              }
              userId={session.data.user.id}
              sessionId={session.data.session.id}
              companyId={selectedCompanyId}
              onCompanyCreated={(id) => {
                setCreatedId(id);
                if (onCompanyCreated) onCompanyCreated(id);
                else
                  router.replace(
                    '/hr/setup?companyId=' + encodeURIComponent(id)
                  );
              }}
            />
          </>
        )}
      </div>
    </main>
  );
}
