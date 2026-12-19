import { useState } from 'react';

import type { HrTimesheet } from '@/config/db/hr-operations-schema';
import type { Column } from '@/components/data-table';

import { ConflictButton } from '../conflict-viewer';
import { WorkLimitLink } from '../work-limits/gateway';
import type { FormsModel } from './forms';
import { hours, newField, t } from './helpers';
import { Badge, Panel } from './primitives';
import { ProjectCombinedWageSummary } from './project-combined-wage-summary';
import { ProjectSalaryPicker } from './project-salary-picker';
import { ProjectSalarySummary } from './project-salary-summary';
import { ProjectTimeAllocationButton } from './project-time-allocation';
import { ProjectTimeQuantities } from './project-time-quantities';
import { ProjectTimeWageSummary } from './project-time-wage-summary';
import { DateRangeFilter, ServerList, StatusFilter } from './server-list';
import type { WorkspaceState } from './state';
import { Row } from './types';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  WorkspaceState,
  'can' | 'w' | 'siteName' | 'mutation' | 'run' | 'search' | 'listAccessScope'
> &
  Pick<ViewHelpersModel, 'Add' | 'personButton' | 'viewButton'> &
  Pick<FormsModel, 'timeForm' | 'openForm' | 'rejectTime'>;

/** The timesheet list pages, filters and role-scopes on the server (`list=timesheets`). */
function TimeList({
  companyId,
  accessScope,
  personId,
  search,
  columns,
}: {
  companyId: string;
  accessScope: string | undefined;
  personId?: string;
  search: string;
  columns: Column<HrTimesheet>[];
}) {
  const [status, setStatus] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StatusFilter
          value={status}
          options={['draft', 'submitted', 'approved', 'rejected', 'void']}
          onChange={setStatus}
        />
        <DateRangeFilter from={range.from} to={range.to} onChange={setRange} />
      </div>
      <ServerList<HrTimesheet>
        list="timesheets"
        companyId={companyId}
        accessScope={accessScope}
        search={search}
        filters={{
          status,
          from: range.from,
          to: range.to,
          personId: personId ?? '',
        }}
        emptyText={t('emptyTime')}
        columns={columns}
      />
    </>
  );
}
export function createTime(ctx: Context) {
  const {
    can,
    Add,
    timeForm,
    w,
    search,
    listAccessScope,
    personButton,
    siteName,
    viewButton,
    openForm,
    mutation,
    run,
    rejectTime,
  } = ctx;
  const renderTime = (pid?: string) => (
    <Panel
      title={t('time')}
      description={t('timeHelp')}
      action={
        can('time.write') && <Add label="newTime" onClick={() => timeForm()} />
      }
    >
      {!pid && !!w?.company?.id && can('project_salary.manage') && (
        <ProjectSalaryPicker companyId={w.company.id} />
      )}
      {!pid &&
        !!w?.company?.id &&
        (can('project_salary.manage') ||
          (can('finance.read') && can('payroll.write'))) && (
          <ProjectSalarySummary companyId={w.company.id} />
        )}
      {!pid &&
        !!w?.company?.id &&
        can('finance.read') &&
        can('time.read') &&
        can('organization.manage') &&
        (can('project_salary.manage') || can('payroll.write')) && (
          <ProjectCombinedWageSummary
            key={w.company.id}
            companyId={w.company.id}
          />
        )}
      {!pid &&
        !!w?.company?.id &&
        can('finance.read') &&
        can('time.read') &&
        can('organization.manage') && (
          <ProjectTimeWageSummary key={w.company.id} companyId={w.company.id} />
        )}
      {!pid &&
        !!w?.company?.id &&
        can('time.read') &&
        can('organization.manage') && (
          <ProjectTimeQuantities
            companyId={w.company.id}
            personButton={personButton}
            viewButton={viewButton}
          />
        )}
      <TimeList
        key={pid ?? ''}
        companyId={w?.company?.id ?? ''}
        accessScope={can('time.read') ? listAccessScope : undefined}
        personId={pid}
        search={pid ? '' : search}
        columns={[
          {
            header: t('field.personId'),
            cell: (r) => (
              <div>
                {personButton(r.personId)}
                <div className="text-muted-foreground mt-1 text-xs">
                  {siteName(r.siteId)}
                </div>
              </div>
            ),
          },
          {
            header: t('field.date'),
            cell: (r) => (
              <div>
                {r.date}
                {!!(r as unknown as Row).startTime && (
                  <div className="text-muted-foreground mt-1 text-xs">
                    {String((r as unknown as Row).startTime)} –{' '}
                    {String((r as unknown as Row).endTime)}
                  </div>
                )}
              </div>
            ),
          },
          {
            header: t('field.normalHours'),
            cell: (r) => hours(r.normalMinutes),
          },
          { header: t('field.otHours'), cell: (r) => hours(r.otMinutes) },
          {
            header: t('field.status'),
            cell: (r) => (
              <div>
                <Badge value={r.status} />
                {r.reviewReason && (
                  <div
                    className="text-destructive mt-1 max-w-40 truncate text-xs"
                    title={r.reviewReason}
                  >
                    {r.reviewReason}
                  </div>
                )}
              </div>
            ),
          },
          {
            header: t('actions'),
            cell: (r) => (
              <div className="flex flex-wrap items-center gap-3">
                {viewButton('timesheet', r.id)}
                {r.status === 'approved' &&
                  can('time.read') &&
                  can('time.approve') &&
                  can('organization.manage') && (
                    <ProjectTimeAllocationButton
                      companyId={w?.company?.id || ''}
                      timesheetId={r.id}
                    />
                  )}
                <WorkLimitLink
                  companyId={w?.company?.id || ''}
                  timesheetId={r.id}
                />
                <ConflictButton
                  companyId={w?.company?.id || ''}
                  source={{ recordType: 'timesheet', id: r.id }}
                  failed={
                    !!mutation.error &&
                    mutation.variables?.action === 'time.approve' &&
                    mutation.variables.data.id === r.id
                  }
                />
                {r.status !== 'void' &&
                  (can('time.approve') ||
                    (can('time.write') &&
                      ['draft', 'rejected'].includes(r.status))) && (
                    <button
                      className="hr-action"
                      onClick={() =>
                        openForm(
                          'voidTime',
                          [newField('reason', 'reason', 'textarea', '', true)],
                          'time.void',
                          { id: r.id, version: r.version }
                        )
                      }
                    >
                      {t('void')}
                    </button>
                  )}
                {can('time.write') &&
                  ['draft', 'rejected'].includes(r.status) && (
                    <>
                      <button className="hr-action" onClick={() => timeForm(r)}>
                        {t('edit')}
                      </button>
                      <button
                        className="hr-action"
                        disabled={mutation.isPending || r.status === 'rejected'}
                        title={
                          r.status === 'rejected'
                            ? t('editBeforeResubmit')
                            : undefined
                        }
                        onClick={() =>
                          void run('time.submit', {
                            id: r.id,
                            version: r.version,
                          }).catch(() => {})
                        }
                      >
                        {t('submit')}
                      </button>
                    </>
                  )}
                {can('time.approve') && r.status === 'submitted' && (
                  <>
                    <button
                      className="hr-action"
                      disabled={mutation.isPending}
                      onClick={() =>
                        void run('time.approve', {
                          id: r.id,
                          version: r.version,
                        }).catch(() => {})
                      }
                    >
                      {t('approve')}
                    </button>
                    <button className="hr-action" onClick={() => rejectTime(r)}>
                      {t('reject')}
                    </button>
                  </>
                )}
              </div>
            ),
          },
        ]}
      />
    </Panel>
  );
  return { renderTime };
}
export type TimeModel = ReturnType<typeof createTime>;
