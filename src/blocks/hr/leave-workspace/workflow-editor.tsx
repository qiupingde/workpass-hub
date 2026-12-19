import { useState } from 'react';

import type {
  LeaveManagementConfiguration,
  LeaveWorkflowDefinition,
} from '@/config/hr/leave-management';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { AddButton, Empty, ErrorNotice, lt } from './common';
import { useManagementWrite } from './use-leave-management';
import { WorkflowRouteSummary } from './workflow-conditions';
import { WorkflowDraft } from './workflow-draft';

// The template catalog stores English names; the cards are translated, so the
// copied draft must be too, or a zh HR user gets "Simple HR approval" in the
// name field. Unknown names (a future template) keep their catalog text.
const TEMPLATE_TEXT: Record<string, string> = {
  'All employees': 'route.allEmployees',
  'Employee requests up to 480 minutes': 'route.employeeShort',
  'Other employee requests': 'route.employeeOther',
  'Other applicants': 'route.otherApplicants',
  'HR approval': 'step.hr',
  'Supervisor approval': 'step.supervisor',
};
const templateText = (text: string) =>
  TEMPLATE_TEXT[text] ? lt('workflow.template.' + TEMPLATE_TEXT[text]) : text;

export function localizedTemplateDefinition(
  id: string,
  definition: LeaveWorkflowDefinition
): LeaveWorkflowDefinition {
  return {
    ...definition,
    name: lt('workflow.template.' + id + '.name'),
    routes: definition.routes.map((route) => ({
      ...route,
      name: templateText(route.name),
      steps: route.steps.map((step) => ({
        ...step,
        name: templateText(step.name),
      })),
    })),
  };
}

export function WorkflowEditor({
  companyId,
  configuration,
}: {
  companyId: string;
  configuration: LeaveManagementConfiguration;
}) {
  const write = useManagementWrite(companyId);
  const [selection, setSelection] = useState<string | null>(null);
  const selected = configuration.workflows.find(
    (record) => record.id === selection
  );
  const template = configuration.workflowTemplates?.find(
    (item) => selection === 'template:' + item.id
  );
  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{lt('workflows')}</h2>
        <AddButton
          onClick={() => setSelection('new')}
          disabled={write.isPending}
        >
          {lt('newWorkflow')}
        </AddButton>
      </div>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('readOnlyVersion')}
      </p>
      {!!configuration.workflowTemplates?.length && (
        <details className="rounded-xl border p-4">
          <summary className="cursor-pointer font-medium">
            {lt('workflow.templates')}
          </summary>
          <p className="text-muted-foreground my-3 text-sm leading-6">
            {lt('workflow.templateHelp')}
          </p>
          <div className="grid gap-3 lg:grid-cols-3">
            {configuration.workflowTemplates.map((item) => (
              <article
                key={item.id}
                className="bg-card flex flex-col gap-3 rounded-lg border p-3"
              >
                <h3 className="font-medium">
                  {lt('workflow.template.' + item.id + '.name')}{' '}
                  <span className="text-muted-foreground text-xs">
                    v{item.version}
                  </span>
                </h3>
                <p className="text-muted-foreground flex-1 text-sm leading-6">
                  {lt('workflow.template.' + item.id + '.description')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={write.isPending}
                  onClick={() => setSelection('template:' + item.id)}
                >
                  {lt('workflow.useTemplate')}
                </Button>
              </article>
            ))}
          </div>
        </details>
      )}
      <ErrorNotice error={write.error} />
      {!configuration.workflows.length ? (
        <Empty>{lt('noWorkflows')}</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {configuration.workflows.map((record) => (
            <article
              className="bg-card space-y-3 rounded-xl border p-4"
              key={record.id}
            >
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {configuredText(
                    record.definition.name,
                    record.definition.nameTranslations,
                    getLocale()
                  )}
                </strong>
                <span className="text-muted-foreground text-sm">
                  v{record.revision} · {lt(record.status)}
                  {record.isCurrent ? ' · ' + lt('current') : ''}
                </span>
              </div>
              <ol className="space-y-3 text-sm">
                {record.definition.routes.map((route, index) => (
                  <li key={index} className="space-y-2 rounded-lg border p-3">
                    <p className="font-medium">
                      {index + 1}.{' '}
                      {configuredText(
                        route.name,
                        route.nameTranslations,
                        getLocale()
                      )}{' '}
                      {index === record.definition.routes.length - 1 && (
                        <span className="text-muted-foreground text-xs">
                          · {lt('workflow.fallback')}
                        </span>
                      )}
                    </p>
                    <WorkflowRouteSummary
                      route={route}
                      configuration={configuration}
                    />
                    <ol className="flex flex-wrap items-center gap-2">
                      {route.steps.map((step, stepIndex) => (
                        <li
                          key={stepIndex}
                          className="bg-muted/40 rounded-md px-2 py-1 text-xs"
                        >
                          {stepIndex + 1}.{' '}
                          {configuredText(
                            step.name,
                            step.nameTranslations,
                            getLocale()
                          )}{' '}
                          · {lt('mode.' + step.mode)}
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={write.isPending}
                  onClick={() => setSelection(record.id)}
                >
                  {lt(record.status === 'draft' ? 'edit' : 'copyDraft')}
                </Button>
                {record.status === 'draft' && (
                  <Button
                    disabled={write.isPending || selection === record.id}
                    onClick={() =>
                      write.mutate({
                        action: 'workflow.publish',
                        data: { id: record.id, version: record.version },
                      })
                    }
                  >
                    {lt('publish')}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {selection && (
        <WorkflowDraft
          key={selection}
          companyId={companyId}
          record={selected}
          initialDefinition={
            template
              ? {
                  ...localizedTemplateDefinition(
                    template.id,
                    template.definition
                  ),
                  templateOrigin: {
                    id: template.id,
                    version: template.version,
                  },
                }
              : undefined
          }
          configuration={configuration}
          busy={write.isPending}
          save={write.mutateAsync}
          close={() => setSelection(null)}
        />
      )}
    </div>
  );
}
