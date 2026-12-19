import {
  ArrowRight,
  Bell,
  Building2,
  ChevronRight,
  FileCheck2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';

import { signOut } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { envConfigs } from '@/config';
import { collectDeadlines } from '@/lib/hr-deadlines';
import { ChoiceField } from '@/components/hr/choice-field';
import { WorkspaceIllustration } from '@/components/hr/workspace-visual';
import { LocaleSelector } from '@/components/locale-selector';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { HrAssistant } from './assistant';
import { EmployeeWorkspace } from './employee-workspace';
import { ExpiryList } from './expiry-list';
import { ForemanWorkspace } from './foreman-workspace';
import { useHrShellBridge } from './hr-shell-context';
import { ProfileChangeReview } from './profile-change/review';
import { AuditLog } from './workspace/audit-log';
import { WorkspaceDialogs } from './workspace/dialogs';
import { choiceLabels, newField, t, today } from './workspace/helpers';
import { useWorkspaceModel } from './workspace/model';
import { createNavigation } from './workspace/navigation';
import { Empty, Panel } from './workspace/primitives';
import { createSourceActions } from './workspace/source-actions';

import './hr.css';

export function HrWorkspace() {
  const model = useWorkspaceModel();
  const shell = useHrShellBridge();
  const {
    session,
    qc,
    companyId,
    setCompanyId,
    recoverCompany,
    rosterDate,
    setRosterDate,
    notificationReturnPath,
    setNotificationOpen,
    setNotificationTab,
    setNotificationInitialChannel,
    tab,
    setTab,
    profileNoticeId,
    setProfileNoticeId,
    teamTab,
    financeTab,
    setPersonId,
    setOnboarding,
    search,
    setSearch,
    setSource,
    workspace,
    workspaceAccess,
    w,
    mutation,
    run,
    people,
    applications,
    activePerson,
    personName,
    memberName,
    showPerson,
    goto,
    openForm,
    companyForm,
    timeForm,
    Add,
    renderApplications,
    renderTime,
    renderFinance,
    renderDocuments,
    renderTeam,
    renderPeople,
    renderPerson,
    renderOverview,
  } = model;

  // A source dialog has its own target. Keep the dossier selection for Back,
  // but never apply that person's filter to another person's authorized source.

  const { sourceRow, sourceActions } = createSourceActions(model);

  const { selectTeam } = createNavigation(model);

  if (session.isPending)
    return (
      <div className="hr-shell flex min-h-screen items-center justify-center gap-3">
        <Loader2 className="text-primary size-5 animate-spin" />
        {t('loading')}
      </div>
    );
  if (!session.data?.user)
    return (
      <div className="hr-shell grid min-h-screen place-items-center p-5">
        <div className="bg-card grid w-full max-w-5xl items-center gap-8 rounded-3xl border p-7 shadow-sm md:grid-cols-2 md:p-12">
          <div className="space-y-7">
            <div className="text-primary flex items-center gap-3 font-semibold">
              <FileCheck2 className="size-8" />
              {envConfigs.app_name}
            </div>
            <h1 className="text-4xl leading-tight font-semibold">
              {t('welcomeTitle')}
            </h1>
            <p className="text-muted-foreground max-w-lg leading-7">
              {t('welcomeHelp')}
            </p>
            <div className="flex gap-3">
              <Link
                href={
                  '/sign-in?callbackUrl=' +
                  encodeURIComponent(notificationReturnPath)
                }
                className={buttonVariants({ size: 'lg' })}
              >
                {t('signIn')}
                <ArrowRight />
              </Link>
            </div>
          </div>
          <WorkspaceIllustration
            kind="team"
            className="mx-auto w-full max-w-md"
          />
        </div>
      </div>
    );
  if (workspaceAccess === 'loading')
    return (
      <div
        className="hr-shell flex min-h-screen items-center justify-center gap-3"
        role="status"
      >
        <Loader2 className="text-primary size-5 animate-spin" />
        {t('loading')}
      </div>
    );
  if (workspaceAccess === 'error')
    return (
      <div className="hr-shell mx-auto max-w-3xl p-5" role="alert">
        <Panel title={t('loadError')}>
          <Button
            onClick={() => {
              if (session.error) void session.refetch();
              else void workspace.refetch();
            }}
          >
            {t('retry')}
          </Button>
          {!session.error && companyId && (
            <div className="mt-4 space-y-2">
              <p className="text-muted-foreground text-sm">
                {t('recoverCompanyHelp')}
              </p>
              <Button variant="outline" onClick={recoverCompany}>
                {t('recoverCompany')}
              </Button>
            </div>
          )}
        </Panel>
      </div>
    );
  return (
    <div className="hr-shell">
      {w?.membership?.role === 'employee' ? (
        <EmployeeWorkspace
          key={
            session.data.user.id +
            ':' +
            session.data.session.id +
            ':' +
            w.company?.id
          }
          userId={session.data.user.id}
          sessionId={session.data.session.id}
          userName={session.data.user.name}
          companyId={w.company?.id || ''}
          companies={w.companies}
          bound={!!w.membership.personId}
          personId={w.membership.personId}
          onCompany={setCompanyId}
          onNotifications={() => {
            setNotificationInitialChannel(undefined);
            setNotificationTab('inbox');
            setNotificationOpen(true);
          }}
          onSignOut={shell?.requestSignOut ?? (() => void signOut())}
        />
      ) : w?.membership?.role === 'foreman' ? (
        <ForemanWorkspace
          data={w}
          date={rosterDate}
          onDateChange={(date) => {
            setRosterDate(date);
            setSource(null);
            setPersonId('');
          }}
          userName={session.data.user.name}
          loading={workspace.isFetching}
          busy={mutation.isPending}
          onRefresh={() => void workspace.refetch()}
          onCompany={(id) => {
            setCompanyId(id);
            setSource(null);
            setPersonId('');
          }}
          onNotifications={() => {
            setNotificationInitialChannel(undefined);
            setNotificationTab('inbox');
            setNotificationOpen(true);
          }}
          onSignOut={shell?.requestSignOut ?? (() => void signOut())}
          onEdit={timeForm}
          onSubmit={(row) =>
            run('time.submit', { id: row.id, version: row.version })
          }
          onVoid={(row) =>
            openForm(
              'voidTime',
              [newField('reason', 'reason', 'textarea', '', true)],
              'time.void',
              { id: row.id, version: row.version }
            )
          }
        />
      ) : (
        <div>
          <div>
            <header className="bg-card/95 sticky top-0 z-20 flex min-h-[72px] flex-wrap items-center gap-2 border-b px-4 py-2 backdrop-blur sm:gap-3 sm:px-5 md:px-8">
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0"
                disabled={!w?.company}
                aria-label={t('notifications.title')}
                onClick={() => {
                  setNotificationInitialChannel(undefined);
                  setNotificationTab('inbox');
                  setNotificationOpen(true);
                }}
              >
                <Bell className="size-4" />
              </Button>
              <Building2 className="text-muted-foreground hidden size-4 sm:block" />
              {w?.companies?.length ? (
                w.companies.length === 1 ? (
                  <span className="min-w-[180px]! flex-1 truncate text-sm font-medium max-sm:order-last max-sm:basis-full">
                    {w.company?.name ?? w.companies[0].name}
                  </span>
                ) : (
                  <div className="min-w-[180px]! flex-1 max-sm:order-last max-sm:basis-full sm:max-w-[260px]">
                    <ChoiceField
                      label={t('selectCompany')}
                      value={w.company?.id ?? ''}
                      required
                      options={w.companies.map((c) => ({
                        value: c.id,
                        label: c.name,
                      }))}
                      onChange={(id) => {
                        if (!setCompanyId(id)) return;
                        setPersonId('');
                        setTab('overview');
                        setSearch('');
                      }}
                      labels={choiceLabels()}
                      inlineLimit={0}
                    />
                  </div>
                )
              ) : (
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {t('workspace')}
                </span>
              )}
              {w?.canCreateCompany && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={companyForm}
                  aria-label={t('createCompany')}
                >
                  <Plus />
                </Button>
              )}
              <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
                {w?.membership && (
                  <span className="text-muted-foreground hidden rounded-full border px-3 py-1 text-[11px] sm:block">
                    <ShieldCheck className="mr-1 inline size-3" />
                    {t('role.' + w.membership.role)}
                  </span>
                )}
                <LocaleSelector className="sm:hidden" />
                <LocaleSelector
                  variant="pill"
                  className="hidden sm:inline-flex"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('refresh')}
                  disabled={workspace.isFetching}
                  onClick={() => void workspace.refetch()}
                >
                  <RefreshCw
                    className={workspace.isFetching ? 'animate-spin' : ''}
                  />
                </Button>
              </div>
            </header>
            <main className="mx-auto max-w-[1580px] space-y-6 px-5 pt-5 pb-24 md:px-8 md:pt-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="text-muted-foreground mb-2 flex items-center gap-2 text-[11px]">
                    <span>{envConfigs.app_name}</span>
                    <ChevronRight className="size-3" />
                    <span>{t(tab)}</span>
                    {tab === 'team' && (
                      <>
                        <ChevronRight className="size-3" />
                        <span>{t(teamTab)}</span>
                      </>
                    )}
                  </div>
                  <h1 className="text-2xl font-semibold md:text-[28px]">
                    {activePerson
                      ? t('personWorkspace')
                      : tab === 'finance'
                        ? t(financeTab)
                        : tab === 'team'
                          ? t(teamTab)
                          : t(tab)}
                  </h1>
                  <p className="text-muted-foreground mt-2 text-sm">
                    {t('subtitle.' + (tab === 'team' ? teamTab : tab))}
                  </p>
                </div>
                {!activePerson &&
                  tab !== 'overview' &&
                  tab !== 'team' &&
                  tab !== 'expiry' && (
                    <div className="relative w-full sm:w-64">
                      <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
                      <Input
                        aria-label={t('search')}
                        placeholder={t('search')}
                        className="bg-card h-9 pl-9"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </div>
                  )}
              </div>
              {workspace.isLoading ? (
                <Panel>
                  <div className="flex items-center gap-3 py-12">
                    <Loader2 className="text-primary size-5 animate-spin" />
                    {t('loading')}
                  </div>
                </Panel>
              ) : workspace.isError ? (
                <Panel title={t('loadError')}>
                  <p className="text-destructive mb-4 text-sm">
                    {workspace.error.message}
                  </p>
                  <Button onClick={() => void workspace.refetch()}>
                    {t('retry')}
                  </Button>
                </Panel>
              ) : !w?.company ? (
                <Panel>
                  <Empty
                    text={
                      w?.canCreateCompany
                        ? t('createCompanyHelp')
                        : t('noCompanyHelp')
                    }
                    action={
                      w?.canCreateCompany ? (
                        <div className="flex flex-wrap justify-center gap-3">
                          <Add label="createCompany" onClick={companyForm} />
                          <Link
                            href="/hr/setup"
                            className={buttonVariants({ variant: 'outline' })}
                          >
                            {t('tenant_templates.quick_start')}
                          </Link>
                        </div>
                      ) : undefined
                    }
                  />
                </Panel>
              ) : activePerson ? (
                renderPerson()
              ) : tab === 'overview' ? (
                renderOverview()
              ) : tab === 'expiry' ? (
                <Panel>
                  <ExpiryList
                    key={w?.company?.id}
                    rows={collectDeadlines(
                      people,
                      applications,
                      w?.records ?? [],
                      w?.documents ?? []
                    )}
                    people={people}
                    today={today()}
                    onPerson={(id) => showPerson(id)}
                    onSource={setSource}
                  />
                </Panel>
              ) : tab === 'people' ? (
                <div className="space-y-5">
                  {w?.company && w.permissions.includes('person.write') && (
                    <ProfileChangeReview
                      key={`${session.data.user.id}:${w.company.id}:${profileNoticeId ?? ''}`}
                      userId={session.data.user.id}
                      companyId={w.company.id}
                      personId={w.membership?.personId ?? null}
                      timezone={w.company.timezone}
                      focusId={profileNoticeId}
                      onShowAll={() => setProfileNoticeId(null)}
                      onChanged={() => void workspace.refetch()}
                    />
                  )}
                  {renderPeople()}
                </div>
              ) : tab === 'applications' ? (
                renderApplications()
              ) : tab === 'time' ? (
                renderTime()
              ) : tab === 'finance' ? (
                renderFinance()
              ) : tab === 'documents' ? (
                renderDocuments()
              ) : tab === 'audit' ? (
                <AuditLog
                  entries={w?.auditLogs ?? []}
                  personName={personName}
                  actorName={memberName}
                />
              ) : (
                renderTeam()
              )}
              <footer className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 py-4 text-[10px]">
                <span>
                  {envConfigs.app_name} · {t('brandCaption')}
                </span>
                <span>{t('timezone')}</span>
              </footer>
            </main>
          </div>
        </div>
      )}
      {w?.company && w.membership && w.membership.role !== 'employee' && (
        <HrAssistant
          key={[w.company.id, session.data.user.id, w.membership.role].join(
            ':'
          )}
          companyId={w.company.id}
          companyName={w.company.name}
          userId={session.data.user.id}
          role={w.membership.role}
          context={
            activePerson ? { entity: 'people', id: activePerson.id } : undefined
          }
          onRefresh={() => qc.invalidateQueries({ queryKey: ['hr-workspace'] })}
          onNavigate={(ref) => {
            if (ref.type === 'notifications') {
              const channel =
                ref.id === 'binding:email'
                  ? 'email'
                  : ref.id === 'binding:whatsapp'
                    ? 'whatsapp'
                    : undefined;
              setNotificationInitialChannel(channel);
              setNotificationTab(
                channel
                  ? 'channels'
                  : ['channels', 'history', 'inbox'].includes(ref.id)
                    ? ref.id
                    : 'inbox'
              );
              setNotificationOpen(true);
            } else if (ref.type === 'person') {
              if (w.membership?.role === 'foreman')
                setSource({ type: 'person', id: ref.id });
              else showPerson(ref.id);
            } else if (ref.type === 'onboarding')
              setOnboarding({ draftId: ref.id });
            else if (ref.type === 'member' || ref.type === 'tag')
              selectTeam(ref.type === 'member' ? 'members' : 'tags');
            else if (ref.type === 'audit') goto('audit');
            else if (ref.type === 'timeline') showPerson(ref.id);
            else setSource({ type: ref.type, id: ref.id });
          }}
        />
      )}
      <WorkspaceDialogs
        {...model}
        sourceRow={sourceRow}
        sourceActions={sourceActions}
      />
    </div>
  );
}
