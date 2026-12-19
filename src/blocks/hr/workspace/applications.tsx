import { hrTaskTitle } from '@/lib/hr-display';
import { RecordGrid } from '@/components/hr/record-grid';

import type { FormsModel } from './forms';
import { CASE_TRANSITIONS, t, today } from './helpers';
import { Badge, Panel } from './primitives';
import type { WorkspaceState } from './state';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  ViewHelpersModel,
  'searchRows' | 'Add' | 'personButton' | 'viewButton'
> &
  Pick<
    WorkspaceState,
    'applications' | 'can' | 'w' | 'setSource' | 'personName' | 'memberName'
  > &
  Pick<FormsModel, 'applicationForm' | 'transitionForm' | 'taskForm'>;
export function createApplications(ctx: Context) {
  const {
    searchRows,
    applications,
    can,
    Add,
    applicationForm,
    personButton,
    viewButton,
    transitionForm,
    taskForm,
    w,
    setSource,
    personName,
    memberName,
  } = ctx;
  const renderApplications = (pid?: string) => {
    const rows = searchRows(
      applications.filter((a) => !pid || a.personId === pid)
    );
    return (
      <div className="space-y-5">
        <Panel
          title={t('applications')}
          description={t('ipaPermitHelp')}
          action={
            can('application.write') && (
              <Add
                label="newApplication"
                onClick={() => applicationForm(undefined, pid)}
              />
            )
          }
        >
          <RecordGrid
            rows={rows}
            emptyText={t('emptyApplications')}
            columns={[
              {
                header: t('field.personId'),
                cell: (a) => (
                  <div className="space-y-1">
                    {personButton(a.personId)}
                    <div className="text-muted-foreground text-xs">
                      {a.reference || t('noReference')}
                    </div>
                  </div>
                ),
              },
              {
                header: t('field.applicationType'),
                cell: (a) => (
                  <div>
                    {t('status.' + a.type)}
                    <div className="text-muted-foreground mt-1 text-xs">
                      {a.employerName}
                    </div>
                  </div>
                ),
              },
              {
                header: t('field.stage'),
                cell: (a) => <Badge value={a.status} />,
              },
              { header: t('field.ipaExpiry'), cell: (a) => a.ipaExpiry || '—' },
              {
                header: t('field.mainContractor'),
                cell: (a) => a.mainContractor || '—',
              },
              { header: t('field.arrivalOn'), cell: (a) => a.arrivalOn || '—' },
              {
                header: t('field.permitExpiry'),
                cell: (a) => a.permitExpiry || '—',
              },
              {
                header: t('actions'),
                cell: (a) => (
                  <div className="flex flex-wrap gap-3">
                    {viewButton('application', a.id)}
                    {can('application.write') && (
                      <>
                        <button
                          className="hr-action"
                          onClick={() => applicationForm(a)}
                        >
                          {t('edit')}
                        </button>
                        <button
                          className="hr-action"
                          disabled={!CASE_TRANSITIONS[a.status]?.length}
                          onClick={() => transitionForm(a)}
                        >
                          {t('updateStage')}
                        </button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </Panel>
        <Panel
          title={t('tasks')}
          description={t('taskHelp')}
          action={
            can('task.write') && (
              <Add label="newTask" onClick={() => taskForm(undefined, pid)} />
            )
          }
        >
          <RecordGrid
            rows={(w?.tasks ?? []).filter((r) => !pid || r.personId === pid)}
            emptyText={t('emptyTasks')}
            columns={[
              {
                header: t('field.taskTitle'),
                cell: (r) => (
                  <div>
                    <button
                      className="hr-action"
                      onClick={() => setSource({ type: 'task', id: r.id })}
                    >
                      {hrTaskTitle(r)}
                    </button>
                    <div className="text-muted-foreground mt-1 text-xs">
                      {personName(r.personId)}
                    </div>
                  </div>
                ),
              },
              {
                header: t('field.assigneeUserId'),
                cell: (r) => memberName(r.assigneeUserId),
              },
              {
                header: t('field.dueOn'),
                cell: (r) => (
                  <span
                    className={
                      r.dueOn && r.dueOn < today() && r.status !== 'done'
                        ? 'text-destructive'
                        : ''
                    }
                  >
                    {r.dueOn || '—'}
                  </span>
                ),
              },
              {
                header: t('field.status'),
                cell: (r) => <Badge value={r.status} />,
              },
              {
                header: t('actions'),
                cell: (r) =>
                  can('task.write') && (
                    <button
                      className="hr-action"
                      onClick={() => taskForm(r, r.personId)}
                    >
                      {t('edit')}
                    </button>
                  ),
              },
            ]}
          />
        </Panel>
      </div>
    );
  };
  return { renderApplications };
}
export type ApplicationsModel = ReturnType<typeof createApplications>;
