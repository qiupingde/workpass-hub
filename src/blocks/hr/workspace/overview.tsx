import {
  Activity,
  ArrowRight,
  BriefcaseBusiness,
  CalendarClock,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  Clock3,
  Plus,
  Users,
} from 'lucide-react';

import { collectDeadlines, daysUntil } from '@/lib/hr-deadlines';
import { hrTaskTitle } from '@/lib/hr-display';
import { WorkspaceHero } from '@/components/hr/workspace-visual';
import { Button } from '@/components/ui/button';

import { ExpiryList } from '../expiry-list';
import type { FormsModel } from './forms';
import { t, today } from './helpers';
import { Empty, Metric, Panel } from './primitives';
import type { WorkspaceState } from './state';
import { eventTitle } from './timeline';

type Context = Pick<
  WorkspaceState,
  | 'w'
  | 'applications'
  | 'people'
  | 'can'
  | 'setSource'
  | 'personName'
  | 'memberName'
  | 'showPerson'
  | 'goto'
> &
  Pick<FormsModel, 'taskForm'>;
export function createOverview(ctx: Context) {
  const {
    w,
    applications,
    people,
    can,
    taskForm,
    setSource,
    personName,
    memberName,
    showPerson,
    goto,
  } = ctx;
  const renderOverview = () => {
    const pending = (w?.timesheets ?? []).filter(
      (r) => r.status === 'submitted'
    );
    const openCases = applications.filter(
      (a) =>
        !['closed', 'rejected', 'withdrawn', 'card_received'].includes(a.status)
    );
    const deadlines = collectDeadlines(
      people,
      applications,
      w?.records ?? [],
      w?.documents ?? []
    );
    const due = deadlines.filter((d) => daysUntil(d.date, today()) <= 60);
    return (
      <div className="space-y-5">
        <WorkspaceHero
          kind="team"
          heading="h2"
          eyebrow={t('workspace')}
          title={t('welcomeTitle')}
          description={t('subtitle.overview')}
        />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Metric
            label={t('totalPeople')}
            value={String(people.length)}
            icon={<Users />}
          />
          <Metric
            label={t('openCases')}
            value={String(openCases.length)}
            icon={<BriefcaseBusiness />}
          />
          <Metric
            label={t('pendingTime')}
            value={String(w?.summary?.pendingTimesheets ?? pending.length)}
            icon={<Clock3 />}
          />
          <Metric
            label={t('dueSoon')}
            value={String(due.length)}
            icon={<CalendarClock />}
          />
        </div>
        <div className="grid items-start gap-5 xl:grid-cols-[1.35fr_1fr]">
          <Panel
            title={t('workQueue')}
            icon={<ClipboardList />}
            description={t('workQueueHelp')}
            action={
              can('task.write') && (
                <Button variant="outline" onClick={() => taskForm()}>
                  <Plus />
                  {t('newTask')}
                </Button>
              )
            }
          >
            {(w?.tasks ?? []).filter(
              (r) => !['done', 'not_applicable'].includes(r.status)
            ).length ? (
              <div className="divide-y">
                {(w?.tasks ?? [])
                  .filter((r) => !['done', 'not_applicable'].includes(r.status))
                  .slice(0, 8)
                  .map((r) => (
                    <button
                      key={r.id}
                      onClick={() => setSource({ type: 'task', id: r.id })}
                      className="flex w-full items-center gap-3 py-4 text-left"
                    >
                      <span className="bg-muted flex size-8 items-center justify-center rounded-lg">
                        <CheckCheck className="text-muted-foreground size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {hrTaskTitle(r)}
                        </span>
                        <span className="text-muted-foreground mt-1 block text-xs">
                          {personName(r.personId)} ·{' '}
                          {memberName(r.assigneeUserId)}
                        </span>
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {r.dueOn || '—'}
                      </span>
                      <ChevronRight className="text-muted-foreground size-4" />
                    </button>
                  ))}
              </div>
            ) : (
              <Empty text={t('emptyTasks')} />
            )}
          </Panel>
          <Panel title={t('expiryWatch')} icon={<CalendarClock />}>
            <ExpiryList
              compact
              rows={deadlines}
              people={people}
              today={today()}
              onPerson={(id) => showPerson(id)}
              onSource={setSource}
              onViewAll={
                can('application.read') ? () => goto('expiry') : undefined
              }
            />
          </Panel>
        </div>
        <Panel
          title={t('recentActivity')}
          icon={<Activity />}
          action={
            <button
              className="hr-action text-xs"
              onClick={() => goto('people')}
            >
              {t('openPeople')} <ArrowRight className="inline size-3" />
            </button>
          }
        >
          <div className="divide-y">
            {(w?.timeline ?? []).slice(0, 6).map((e) => (
              <div key={e.id} className="flex items-center gap-3 py-3">
                <span className="bg-accent rounded-lg p-2">
                  <Activity className="text-primary size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <button
                    className="hr-action text-sm"
                    onClick={() => showPerson(e.personId)}
                  >
                    {personName(e.personId)}
                  </button>
                  <p className="text-muted-foreground mt-1 truncate text-xs">
                    {eventTitle(e)}
                  </p>
                </div>
                <span className="text-muted-foreground text-xs">
                  {e.occurredOn}
                </span>
              </div>
            ))}
            {!(w?.timeline ?? []).length && <Empty text={t('emptyTimeline')} />}
          </div>
        </Panel>
      </div>
    );
  };
  return { renderOverview };
}
export type OverviewModel = ReturnType<typeof createOverview>;
