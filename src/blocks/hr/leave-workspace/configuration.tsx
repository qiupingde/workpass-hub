import { useState } from 'react';

import type { LeaveManagementConfiguration } from '@/config/hr/leave-management';
import { Button } from '@/components/ui/button';

import { allowWorkspaceDraftNavigation } from '../workspace/draft-navigation';
import { Empty, lt } from './common';
import { PolicyEditor } from './policy-editor';
import { ReassignmentCandidateManager } from './reassignment-candidate-manager';
import { RosterTenantSetting } from './roster-tenant-setting';
import { WorkCalendarEditor } from './work-calendar-editor';
import { WorkflowEditor } from './workflow-editor';

export function Configuration({
  companyId,
  userId,
  sessionId,
  configuration,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  configuration: LeaveManagementConfiguration;
}) {
  const [tab, setTab] = useState(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('section') ===
      'workCalendar'
      ? 'workCalendar'
      : 'workflows'
  );
  if (!configuration.canManage) return <Empty>{lt('noAccess')}</Empty>;
  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label={lt('configuration')}>
        {['workflows', 'policies', 'workCalendar'].map((value) => (
          <Button
            key={value}
            variant={tab === value ? 'secondary' : 'ghost'}
            onClick={() => {
              if (value === tab || allowWorkspaceDraftNavigation())
                setTab(value);
            }}
            aria-current={tab === value ? 'page' : undefined}
          >
            {lt(value)}
          </Button>
        ))}
      </nav>
      {tab === 'workflows' && (
        <>
          <ReassignmentCandidateManager
            key={`${companyId}:${userId}:${sessionId}`}
            companyId={companyId}
            userId={userId}
            sessionId={sessionId}
            approvers={configuration.approvers}
          />
          <WorkflowEditor companyId={companyId} configuration={configuration} />
        </>
      )}
      {tab === 'policies' && (
        <>
          <RosterTenantSetting key={companyId} companyId={companyId} />
          <PolicyEditor companyId={companyId} configuration={configuration} />
        </>
      )}
      {tab === 'workCalendar' && (
        <WorkCalendarEditor
          key={configuration.calendar.version}
          companyId={companyId}
          configuration={configuration}
        />
      )}
    </div>
  );
}
