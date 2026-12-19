import { CheckCircle2, Circle, Clock3 } from 'lucide-react';

import type {
  LeaveApprovalStageDto,
  LeaveWorkflowMatch,
} from '@/config/hr/leave-management';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';

import { stamp, t } from '../workspace/helpers';
import { lt } from './common';

export function ApprovalStages({
  stages,
  history = false,
  workflowMatch,
  workflowName,
  workflowNameTranslations,
  displayApproverName,
}: {
  stages: LeaveApprovalStageDto[];
  history?: boolean;
  workflowMatch?: LeaveWorkflowMatch;
  workflowName?: string;
  workflowNameTranslations?: LeaveWorkflowMatch['routeNameTranslations'];
  displayApproverName?: (
    person: LeaveApprovalStageDto['approvers'][number]
  ) => string;
}) {
  return (
    <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      {workflowName && (
        <p className="text-sm">
          {lt('workflow')}:{' '}
          {configuredText(workflowName, workflowNameTranslations, getLocale())}
        </p>
      )}
      {workflowMatch && (
        <div className="bg-muted/30 rounded-lg p-3 text-sm">
          <p className="font-medium">
            {lt('workflow.matchedRoute')}: {workflowMatch.routeIndex}.{' '}
            {configuredText(
              workflowMatch.routeName,
              workflowMatch.routeNameTranslations,
              getLocale()
            )}
          </p>
          <p className="text-muted-foreground mt-1">
            {lt(
              workflowMatch.fallback
                ? 'workflow.fallbackUsed'
                : 'workflow.firstMatch'
            )}
          </p>
        </div>
      )}
      <ol className="space-y-3">
        {stages.map((stage) => (
          <li key={stage.index} className="rounded-lg border p-3 text-sm">
            <div className="flex items-start gap-2">
              {stage.status === 'completed' ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              ) : stage.status === 'current' ? (
                <Clock3 className="mt-0.5 size-4 shrink-0" />
              ) : (
                <Circle className="mt-0.5 size-4 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {configuredText(
                    stage.name,
                    stage.nameTranslations,
                    getLocale()
                  )}{' '}
                  <span className="text-muted-foreground font-normal">
                    · {lt('mode.' + stage.mode)} ·{' '}
                    {lt('stageStatus.' + stage.status)}
                  </span>
                </p>
                <ul className="mt-2 space-y-2">
                  {stage.approvers.map((person) => (
                    <li key={person.userId}>
                      <p>
                        {displayApproverName?.(person) ?? person.name}{' '}
                        <span className="text-muted-foreground">
                          ·{' '}
                          {person.decision === 'pending' &&
                          (stage.status === 'stopped' ||
                            stage.status === 'completed')
                            ? lt('notRequired')
                            : t('leave.status.' + person.decision)}
                        </span>
                      </p>
                      {history && person.reason && (
                        <p className="text-muted-foreground mt-1 whitespace-pre-wrap">
                          {person.reason}
                        </p>
                      )}
                      {history && person.decidedAt && (
                        <p className="text-muted-foreground mt-1 text-xs">
                          {stamp(person.decidedAt)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {history && stages.some((stage) => stage.status === 'current') && (
        <p className="text-muted-foreground text-sm">
          {lt('workflow.reviewerChanges')}
        </p>
      )}
    </div>
  );
}
