import { Pencil } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { m } from '@/paraglide/messages.js';
import { RecordGrid } from '@/components/hr/record-grid';
import { Button } from '@/components/ui/button';

import { EmployeeAccessPanel } from './employee-access';
import type { FormsModel } from './forms';
import { t } from './helpers';
import { Badge, Panel } from './primitives';
import { StaffAccountButton } from './staff-account-dialog';
import type { WorkspaceState } from './state';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  WorkspaceState,
  'teamTab' | 'can' | 'w' | 'applications' | 'memberName' | 'siteName' | 'run'
> &
  Pick<ViewHelpersModel, 'Add' | 'personButton'> &
  Pick<
    FormsModel,
    | 'tagForm'
    | 'memberForm'
    | 'siteForm'
    | 'assignmentForm'
    | 'companyEditForm'
    | 'companyForm'
  >;
export function createTeam(ctx: Context) {
  const {
    teamTab,
    run,
    can,
    Add,
    tagForm,
    w,
    applications,
    memberForm,
    siteForm,
    memberName,
    assignmentForm,
    personButton,
    siteName,
    companyEditForm,
    companyForm,
  } = ctx;
  const renderTeam = () => (
    <div className="space-y-5">
      {(teamTab === 'members' || teamTab === 'companySettings') &&
        w?.company &&
        can('employee_access.issue') &&
        (w.membership?.role === 'admin' || w.membership?.role === 'hr') && (
          <EmployeeAccessPanel
            key={w.company.id}
            companyId={w.company.id}
            admin={w.membership.role === 'admin'}
          />
        )}
      {can('face.manage') && (
        <Link
          href={
            '/hr-face?companyId=' + encodeURIComponent(w?.company?.id ?? '')
          }
          className="hr-action"
        >
          {t('face.title')}
        </Link>
      )}
      {teamTab === 'tags' && can('tag.read') && (
        <Panel
          title={t('tags')}
          description={t('tagHelp')}
          action={
            can('tag.write') && <Add label="newTag" onClick={() => tagForm()} />
          }
        >
          <RecordGrid
            rows={w?.tags ?? []}
            emptyText={t('emptyTags')}
            columns={[
              {
                header: t('field.tagName'),
                cell: (tag) => (
                  <span className="inline-flex items-center gap-2 text-sm">
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: tag.color }}
                    />
                    {tag.name}
                  </span>
                ),
              },
              {
                header: t('field.tagDescription'),
                cell: (tag) => tag.description || '—',
              },
              {
                header: t('field.status'),
                cell: (tag) =>
                  tag.archived ? t('tagArchived') : t('status.active'),
              },
              {
                header: t('actions'),
                cell: (tag) =>
                  can('tag.write') && (
                    <button className="hr-action" onClick={() => tagForm(tag)}>
                      {t('edit')}
                    </button>
                  ),
              },
            ]}
          />
        </Panel>
      )}
      {teamTab === 'members' && can('member.read') && (
        <Panel
          title={t('members')}
          description={t('memberHelp')}
          action={
            can('member.write') && (
              <div className="flex flex-wrap gap-2">
                <StaffAccountButton run={run} />
                <Add label="newMember" onClick={() => memberForm()} />
              </div>
            )
          }
        >
          <RecordGrid
            rows={w?.members ?? []}
            emptyText={t('emptyMembers')}
            columns={[
              {
                header: t('field.fullName'),
                cell: (r) => (
                  <div>
                    {r.name || '—'}
                    <div className="text-muted-foreground mt-1 text-xs">
                      {r.email?.endsWith('@employee.workpass.invalid')
                        ? m['hr.employee_access.employee_number_sign_in']()
                        : r.email}
                    </div>
                  </div>
                ),
              },
              {
                header: t('field.role'),
                cell: (r) => (
                  <span className="hr-pill">{t('role.' + r.role)}</span>
                ),
              },
              {
                header: t('roleScope'),
                cell: (r) => (
                  <span className="text-muted-foreground text-xs">
                    {t('scope.' + r.role)}
                  </span>
                ),
              },
              {
                header: t('field.linkedEmployee'),
                cell: (r) =>
                  r.personId ? personButton(r.personId) : t('unlinkedEmployee'),
              },
              {
                header: t('field.status'),
                cell: (r) => <Badge value={r.active ? 'active' : 'inactive'} />,
              },
              {
                header: t('actions'),
                cell: (r) =>
                  can('member.write') && (
                    <button className="hr-action" onClick={() => memberForm(r)}>
                      {t('edit')}
                    </button>
                  ),
              },
            ]}
          />
        </Panel>
      )}
      {teamTab === 'sites' && can('site.read') && (
        <Panel
          title={t('sites')}
          action={
            can('site.write') && (
              <Add label="newSite" onClick={() => siteForm()} />
            )
          }
        >
          <RecordGrid
            rows={w?.sites ?? []}
            emptyText={t('emptySites')}
            columns={[
              {
                header: t('field.siteName'),
                cell: (r) => (
                  <div className="font-medium">
                    {r.name}
                    <div className="text-muted-foreground mt-1 text-xs font-normal">
                      {r.address}
                    </div>
                    {r.latitude != null && r.longitude != null && (
                      <div className="text-muted-foreground mt-0.5 font-mono text-xs font-normal">
                        {r.latitude}, {r.longitude}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                header: t('field.foremanUserId'),
                cell: (r) => memberName(r.foremanUserId),
              },
              {
                header: t('field.status'),
                cell: (r) => <Badge value={r.status} />,
              },
              {
                header: t('actions'),
                cell: (r) =>
                  can('site.write') && (
                    <button className="hr-action" onClick={() => siteForm(r)}>
                      {t('edit')}
                    </button>
                  ),
              },
            ]}
          />
        </Panel>
      )}
      {teamTab === 'assignments' && can('site.read') && (
        <Panel
          title={t('assignments')}
          description={t('assignmentHelp')}
          action={
            can('site.write') && (
              <Add label="newAssignment" onClick={() => assignmentForm()} />
            )
          }
        >
          <RecordGrid
            rows={w?.assignments ?? []}
            emptyText={t('emptyAssignments')}
            columns={[
              {
                header: t('field.personId'),
                cell: (r) => personButton(r.personId),
              },
              { header: t('field.siteId'), cell: (r) => siteName(r.siteId) },
              {
                header: t('field.foremanUserId'),
                cell: (r) => memberName(r.foremanUserId),
              },
              { header: t('field.startOn'), cell: (r) => r.startOn },
              { header: t('field.endOn'), cell: (r) => r.endOn || '—' },
              {
                header: t('actions'),
                cell: (r) =>
                  can('site.write') && (
                    <button
                      className="hr-action"
                      onClick={() => assignmentForm(r)}
                    >
                      {t('edit')}
                    </button>
                  ),
              },
            ]}
          />
        </Panel>
      )}
      {teamTab === 'companySettings' && w?.membership?.role === 'admin' && (
        <Panel
          title={t('companySettings')}
          description={t('companySettingsHelp')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={companyEditForm}>
                <Pencil />
                {t('editCompany')}
              </Button>
              {w.canCreateCompany && (
                <Add label="createCompany" onClick={companyForm} />
              )}
            </div>
          }
        >
          <dl className="grid max-w-3xl gap-6 sm:grid-cols-2">
            {[
              [t('field.companyName'), w.company?.name],
              [t('field.uen'), w.company?.uen],
              [t('field.cpfNumber'), w.company?.cpfNumber],
              [t('currency'), 'SGD · S$'],
              [t('timezoneLabel'), 'Asia/Singapore · UTC+08:00'],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="mt-2 text-sm font-medium">{value || '—'}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      )}
    </div>
  );
  return { renderTeam };
}
export type TeamModel = ReturnType<typeof createTeam>;
