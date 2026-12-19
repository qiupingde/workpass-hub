import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Assignments } from './scheduling-workspace/assignments';
import { ScheduleCalendar } from './scheduling-workspace/calendar';
import {
  Empty,
  ErrorNotice,
  Field,
  Notice,
  selectClass,
  st,
  validMonth,
} from './scheduling-workspace/common';
import { PersonPicker } from './scheduling-workspace/person-picker';
import { SchedulePreviewPanel } from './scheduling-workspace/preview';
import { Shifts } from './scheduling-workspace/shifts';
import { Snapshots } from './scheduling-workspace/snapshots';
import {
  useScheduleConfiguration,
  type ScheduleContext,
} from './scheduling-workspace/use-scheduling';
import { t, today } from './workspace/helpers';

interface Boot {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
}
function CompanyScheduling({ ctx }: { ctx: ScheduleContext }) {
  const configuration = useScheduleConfiguration(ctx);
  const [tab, setTab] = useState('calendar');
  const [month, setMonth] = useState(today().slice(0, 7));
  const [selectedPerson, setPerson] = useState('');
  const [previewDate, setPreviewDate] = useState(today());
  if (configuration.isPending) return <p role="status">{st('loading')}</p>;
  if (configuration.error)
    return (
      <div className="space-y-3">
        <ErrorNotice error={configuration.error} />
        <Button variant="outline" onClick={() => void configuration.refetch()}>
          {st('refresh')}
        </Button>
      </div>
    );
  const data = configuration.data;
  if (!data) return null;
  const personId = data.canReadTeam
    ? selectedPerson || data.personId || ''
    : data.personId || '';
  const tabs = [
    'calendar',
    'assignments',
    'preview',
    'snapshots',
    ...(data.canManage ? ['shifts'] : []),
  ];
  const activeTab = tabs.includes(tab) ? tab : 'calendar';
  return (
    <>
      {configuration.isFetching && <p role="status">{st('loading')}</p>}
      <div className="space-y-5" hidden={configuration.isFetching}>
        <p className="text-muted-foreground text-sm">
          {st('timezone')}: {data.timezone} · {st('calendarVersion')}:{' '}
          {data.calendar.version}
        </p>
        {!data.calendar.configured && (
          <Notice>{st('explanation.calendar_unconfigured')}</Notice>
        )}
        <nav
          aria-label={st('title')}
          className="flex flex-wrap gap-2 border-b pb-4"
        >
          {tabs.map((value) => (
            <Button
              key={value}
              aria-current={activeTab === value ? 'page' : undefined}
              variant={activeTab === value ? 'default' : 'outline'}
              onClick={() => setTab(value)}
            >
              {st(value)}
            </Button>
          ))}
        </nav>
        <Link
          href={'/hr-roster?companyId=' + encodeURIComponent(ctx.companyId)}
          className={buttonVariants({ variant: 'outline' })}
        >
          {t('roster.title')}
        </Link>
        <Link
          href={
            '/hr-roster-planning?companyId=' + encodeURIComponent(ctx.companyId)
          }
          className={buttonVariants({ variant: 'outline' })}
        >
          {t('rosterPlanning.title')}
        </Link>
        {activeTab === 'shifts' ? (
          <Shifts ctx={ctx} configuration={data} />
        ) : (
          <>
            <div className="max-w-sm">
              <Field label={st('month')}>
                <Input
                  type="month"
                  value={month}
                  onChange={(e) => {
                    setMonth(e.target.value);
                    setPerson('');
                    setPreviewDate(e.target.value + '-01');
                  }}
                />
              </Field>
            </div>
            {!validMonth(month) ? (
              <Empty>{st('validMonth')}</Empty>
            ) : (
              <>
                {data.canReadTeam && (
                  <PersonPicker
                    key={month}
                    ctx={ctx}
                    month={month}
                    value={personId}
                    onChange={setPerson}
                  />
                )}
                {!personId ? (
                  <Empty>
                    {st(data.canReadTeam ? 'choosePerson' : 'unbound')}
                  </Empty>
                ) : (
                  <div key={`${personId}:${month}:${activeTab}`}>
                    {activeTab === 'calendar' && (
                      <ScheduleCalendar
                        ctx={ctx}
                        personId={personId}
                        month={month}
                        onPreview={(date) => {
                          setPreviewDate(date);
                          setTab('preview');
                        }}
                      />
                    )}
                    {activeTab === 'assignments' && (
                      <Assignments
                        ctx={ctx}
                        personId={personId}
                        month={month}
                        canManage={data.canManage}
                      />
                    )}
                    {activeTab === 'preview' && (
                      <SchedulePreviewPanel
                        ctx={ctx}
                        personId={personId}
                        initialDate={
                          previewDate.startsWith(month)
                            ? previewDate
                            : month + '-01'
                        }
                        configuration={data}
                      />
                    )}
                    {activeTab === 'snapshots' && (
                      <Snapshots ctx={ctx} personId={personId} month={month} />
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
export function SchedulingWorkspace() {
  const session = useSession();
  const [companyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const userId = session.data?.user.id;
  const boot = useQuery({
    queryKey: ['scheduling-companies', userId, companyId],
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
  const returnPath =
    '/hr' +
    (selected || companyId
      ? '?companyId=' + encodeURIComponent(selected || companyId)
      : '');
  const callback =
    '/hr-scheduling' +
    (companyId ? '?companyId=' + encodeURIComponent(companyId) : '');
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <Link
          href={returnPath}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {st('back')}
        </Link>
        <header>
          <h1 className="flex items-center gap-3 text-3xl font-semibold">
            <CalendarClock />
            {st('title')}
          </h1>
          <p className="text-muted-foreground mt-2 max-w-4xl leading-7">
            {st('help')}
          </p>
        </header>
        {session.isPending ? (
          <p role="status">{st('loading')}</p>
        ) : !userId ? (
          <Link
            href={'/sign-in?callbackUrl=' + encodeURIComponent(callback)}
            className={buttonVariants()}
          >
            {st('signIn')}
          </Link>
        ) : !selected && (boot.isPending || boot.isFetching) ? (
          <p role="status">{st('loading')}</p>
        ) : (
          <>
            <div className="max-w-lg">
              <Field label={st('company')}>
                <select
                  className={selectClass}
                  value={selected || companyId}
                  disabled={boot.isFetching}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    const url = new URL(window.location.href);
                    url.searchParams.set('companyId', e.target.value);
                    window.history.replaceState(window.history.state, '', url);
                  }}
                >
                  {!boot.data?.companies.length && (
                    <option value="">{st('noCompany')}</option>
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
            {boot.isFetching && !boot.isPending && (
              <p role="status">{st('loading')}</p>
            )}
            {boot.isPending ? (
              <p role="status">{st('loading')}</p>
            ) : boot.error ? (
              <Button variant="outline" onClick={() => void boot.refetch()}>
                {st('refresh')}
              </Button>
            ) : !selected ? (
              <Empty>{st('noCompany')}</Empty>
            ) : (
              <div hidden={boot.isFetching}>
                <CompanyScheduling
                  key={userId + ':' + selected}
                  ctx={{ userId, companyId: selected }}
                />
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
