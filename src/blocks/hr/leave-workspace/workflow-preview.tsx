import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';

import type {
  LeaveManagementConfiguration,
  LeaveType,
  LeaveWorkflowDefinition,
  LeaveWorkflowPreview,
} from '@/config/hr/leave-management';
import { apiPost } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import { ApprovalStages } from './approval-stages';
import { ErrorNotice, Field, lt, selectClass } from './common';
import { leaveApproverLabels, leavePersonLabels } from './person-label';
import { applicantFields, workflowValues } from './workflow-conditions';

export function WorkflowPreview({
  companyId,
  definition,
  configuration,
}: {
  companyId: string;
  definition: LeaveWorkflowDefinition;
  configuration: LeaveManagementConfiguration;
}) {
  const [personId, setPersonId] = useState('');
  const [leaveType, setLeaveType] = useState<LeaveType>('annual');
  const [durationMinutes, setDurationMinutes] = useState('480');
  const [startOn, setStartOn] = useState('');
  const [endOn, setEndOn] = useState('');
  const data = {
    definition,
    personId,
    leaveType,
    durationMinutes: Number(durationMinutes),
    startOn,
    endOn,
  };
  const signature = JSON.stringify({ companyId, data });
  const preview = useMutation({
    mutationFn: async (request: typeof data) => ({
      signature: JSON.stringify({ companyId, data: request }),
      result: await apiPost<LeaveWorkflowPreview>('/api/hr/leave-management', {
        companyId,
        action: 'workflow.preview',
        data: request,
      }),
    }),
  });
  const result =
    preview.data?.signature === signature ? preview.data.result : undefined;
  const approverLabels = leaveApproverLabels(configuration.approvers, (role) =>
    t('role.' + role)
  );
  const personLabels = leavePersonLabels(configuration.people);
  const valid =
    !!personId &&
    !!startOn &&
    !!endOn &&
    endOn >= startOn &&
    Number.isInteger(data.durationMinutes) &&
    data.durationMinutes > 0 &&
    data.durationMinutes <= 44640;
  return (
    <section
      className="space-y-4 rounded-xl border p-4"
      aria-label={lt('workflow.preview')}
    >
      <h4 className="flex items-center gap-2 font-semibold">
        <FlaskConical className="size-4" />
        {lt('workflow.preview')}
      </h4>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('workflow.previewHelp')}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={lt('workflow.person')}>
          <select
            value={personId}
            onChange={(event) => setPersonId(event.target.value)}
            className={selectClass}
          >
            <option value="">{lt('workflow.selectPerson')}</option>
            {configuration.people.map((person) => (
              <option key={person.id} value={person.id}>
                {personLabels.get(person.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('leave.typeLabel')}>
          <select
            value={leaveType}
            onChange={(event) => setLeaveType(event.target.value as LeaveType)}
            className={selectClass}
          >
            {(['annual', 'sick', 'unpaid', 'other'] as LeaveType[]).map(
              (type) => (
                <option key={type} value={type}>
                  {t('leave.type.' + type)}
                </option>
              )
            )}
          </select>
        </Field>
        <Field label={lt('workflow.previewMinutes')}>
          <Input
            type="number"
            min={1}
            max={44640}
            step={1}
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(event.target.value)}
          />
        </Field>
        <Field label={lt('workflow.startOn')}>
          <Input
            type="date"
            value={startOn}
            onChange={(event) => setStartOn(event.target.value)}
          />
        </Field>
        <Field label={lt('workflow.endOn')}>
          <Input
            type="date"
            min={startOn || undefined}
            value={endOn}
            onChange={(event) => setEndOn(event.target.value)}
          />
        </Field>
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={!valid || preview.isPending}
        onClick={() => preview.mutate(data)}
      >
        {lt(preview.isPending ? 'workflow.previewing' : 'workflow.runPreview')}
      </Button>
      <ErrorNotice
        error={
          JSON.stringify({ companyId, data: preview.variables }) === signature
            ? preview.error
            : null
        }
      />
      {preview.data && !result && (
        <p role="status" className="text-muted-foreground text-sm">
          {lt('workflow.previewStale')}
        </p>
      )}
      {result && (
        <div className="space-y-4" aria-live="polite">
          <p className="font-medium">
            {lt(
              result.canSubmit
                ? 'workflow.previewReady'
                : 'workflow.previewBlocked'
            )}
          </p>
          {result.match && (
            <div className="bg-muted/30 space-y-2 rounded-lg p-3 text-sm">
              <p className="font-semibold">
                {lt('workflow.matchedRoute')}: {result.match.routeIndex} ·{' '}
                {configuredText(
                  result.match.routeName,
                  result.match.routeNameTranslations,
                  getLocale()
                )}
              </p>
              <p>
                {lt(
                  result.match.fallback
                    ? 'workflow.fallbackUsed'
                    : 'workflow.firstMatch'
                )}
              </p>
              {result.match.conditions.some((condition) =>
                (applicantFields as string[]).includes(condition.field)
              ) && (
                <p>
                  {lt('workflow.combine')}:{' '}
                  {lt(
                    result.match.mode === 'all'
                      ? 'workflow.allRules'
                      : 'workflow.anyRule'
                  )}
                </p>
              )}
              <ul className="space-y-2">
                {result.match.conditions.map((condition, index) => (
                  <li key={index} className="rounded border p-2">
                    <p className="font-medium">
                      {lt('workflow.field.' + condition.field)} ·{' '}
                      {lt(
                        condition.matched
                          ? 'workflow.matched'
                          : 'workflow.unmatched'
                      )}
                    </p>
                    <p>
                      {lt('workflow.expected')}:{' '}
                      {workflowValues(
                        configuration,
                        condition.field,
                        condition.values
                      )}
                    </p>
                    <p>
                      {lt('workflow.actual')}:{' '}
                      {condition.actual.length
                        ? workflowValues(
                            configuration,
                            condition.field,
                            condition.actual
                          )
                        : lt('workflow.missingAttribute')}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.blockers.length > 0 && (
            <ul className="space-y-2">
              {result.blockers.map((blocker, index) => (
                <li key={index}>
                  <ErrorNotice error={blocker} />
                </li>
              ))}
            </ul>
          )}
          <ApprovalStages
            stages={result.stages}
            displayApproverName={(person) => {
              const current = configuration.approvers.find(
                (candidate) => candidate.userId === person.userId
              );
              return current?.name === person.name
                ? (approverLabels.get(person.userId) ?? person.name)
                : person.name;
            }}
          />
        </div>
      )}
    </section>
  );
}
