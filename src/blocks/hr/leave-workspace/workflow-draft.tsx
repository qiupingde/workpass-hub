import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { z } from 'zod';

import type {
  LeaveManagementConfiguration,
  LeaveType,
  LeaveVersioned,
  LeaveWorkflowDefinition,
  LeaveWorkflowRoute,
  LeaveWorkflowStep,
} from '@/config/hr/leave-management';
import {
  isUnconditionalLeaveRoute,
  jointlyShadowedLeaveRoutes,
  shadowedLeaveRoutes,
} from '@/config/hr/leave-workflow-shadow';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import {
  AddButton,
  Empty,
  ErrorNotice,
  Field,
  lt,
  panelClass,
  selectClass,
  Toggle,
} from './common';
import { cleanNames, NameTranslations } from './name-translations';
import { leaveApproverLabels } from './person-label';
import { type SaveManagement } from './use-leave-management';
import { WorkflowApproverSelectors } from './workflow-approvers';
import { WorkflowConditions } from './workflow-conditions';
import { WorkflowPreview } from './workflow-preview';

type Version = LeaveVersioned<LeaveWorkflowDefinition>;
const newStep = (): LeaveWorkflowStep => ({
  name: '',
  mode: 'any',
  approvers: { kind: 'hr' },
});
const newRoute = (): LeaveWorkflowRoute => ({
  name: '',
  leaveTypes: [],
  steps: [newStep()],
});
function move<T>(items: T[], index: number, offset: number): T[] {
  const copy = [...items];
  [copy[index], copy[index + offset]] = [copy[index + offset], copy[index]];
  return copy;
}

export function WorkflowDraft({
  companyId,
  record: incomingRecord,
  initialDefinition,
  configuration,
  busy,
  save,
  close,
}: {
  companyId: string;
  record?: Version;
  initialDefinition?: LeaveWorkflowDefinition;
  configuration: LeaveManagementConfiguration;
  busy: boolean;
  save: SaveManagement;
  close: () => void;
}) {
  const approverLabels = leaveApproverLabels(configuration.approvers, (role) =>
    t('role.' + role)
  );
  // Keep the opening revision for CAS; a background refresh must not erase edits
  // or upgrade their expected version and overwrite a concurrent editor.
  const [record] = useState(() =>
    incomingRecord ? structuredClone(incomingRecord) : undefined
  );
  const [routes, setRoutes] = useState<LeaveWorkflowRoute[]>(() =>
    structuredClone(
      record?.definition.routes || initialDefinition?.routes || [newRoute()]
    )
  );
  const [error, setError] = useState('');
  const [nameTranslations, setNameTranslations] = useState(() =>
    structuredClone(
      record?.definition.nameTranslations ||
        initialDefinition?.nameTranslations ||
        {}
    )
  );
  const templateOrigin =
    record?.definition.templateOrigin ?? initialDefinition?.templateOrigin;
  const form = useForm({
    defaultValues: {
      name: record?.definition.name || initialDefinition?.name || '',
    },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1, lt('required')).max(100),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      const last = routes.at(-1);
      if (
        !last ||
        last.leaveTypes.length ||
        last.minMinutes !== undefined ||
        last.maxMinutes !== undefined ||
        last.applicant !== undefined
      ) {
        setError(lt('fallbackRequired'));
        return;
      }
      if (
        routes.some(
          (route) =>
            route.applicant &&
            (!route.applicant.rules.length ||
              route.applicant.rules.some((rule) => !rule.values.length))
        )
      ) {
        setError(lt('workflow.conditionRequired'));
        return;
      }
      if (routes.slice(0, -1).some(isUnconditionalLeaveRoute)) {
        setError(lt('workflow.earlyFallback'));
        return;
      }
      if (
        routes.some(
          (route) =>
            !route.name.trim() ||
            !route.steps.length ||
            route.steps.some((step) => !step.name.trim()) ||
            (route.minMinutes !== undefined &&
              (!Number.isInteger(route.minMinutes) ||
                route.minMinutes < 1 ||
                route.minMinutes > 44640)) ||
            (route.maxMinutes !== undefined &&
              (!Number.isInteger(route.maxMinutes) ||
                route.maxMinutes < 1 ||
                route.maxMinutes > 44640)) ||
            (route.minMinutes !== undefined &&
              route.maxMinutes !== undefined &&
              route.minMinutes > route.maxMinutes)
        )
      ) {
        setError(lt('routeInvalid'));
        return;
      }
      if (
        routes.some((route) =>
          route.steps.some(
            (step) =>
              (step.approvers.kind === 'users' &&
                !step.approvers.userIds?.length) ||
              (step.approvers.kind === 'roles' &&
                !step.approvers.roleIds?.length) ||
              (step.approvers.kind === 'positions' &&
                !step.approvers.positionIds?.length)
          )
        )
      ) {
        setError(lt('selectApprovers'));
        return;
      }
      try {
        await save({
          action: 'workflow.save',
          data: {
            ...(record ? { id: record.id, version: record.version } : {}),
            definition: {
              name: value.name.trim(),
              nameTranslations: cleanNames(nameTranslations),
              ...(templateOrigin ? { templateOrigin } : {}),
              routes: routes.map((route) => ({
                ...route,
                name: route.name.trim(),
                nameTranslations: cleanNames(route.nameTranslations),
                steps: route.steps.map((step) => ({
                  ...step,
                  name: step.name.trim(),
                  nameTranslations: cleanNames(step.nameTranslations),
                })),
              })),
            },
          },
        });
        close();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : lt('required'));
      }
    },
  });
  function patchRoute(index: number, patch: Partial<LeaveWorkflowRoute>) {
    setRoutes((current) =>
      current.map((route, i) => (i === index ? { ...route, ...patch } : route))
    );
  }
  function patchStep(
    routeIndex: number,
    stepIndex: number,
    patch: Partial<LeaveWorkflowStep>
  ) {
    setRoutes((current) =>
      current.map((route, i) =>
        i === routeIndex
          ? {
              ...route,
              steps: route.steps.map((step, j) =>
                j === stepIndex ? { ...step, ...patch } : step
              ),
            }
          : route
      )
    );
  }
  const shadowedRoutes = shadowedLeaveRoutes(routes);
  const jointlyShadowedRoutes = jointlyShadowedLeaveRoutes(routes);
  return (
    <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <form
        className={panelClass}
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <div className="flex flex-wrap justify-between gap-3">
          <h3 className="text-lg font-semibold">
            {record?.status === 'published'
              ? lt('copyDraft')
              : record
                ? lt('edit')
                : lt('newWorkflow')}
          </h3>
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>
            {lt('close')}
          </Button>
        </div>
        <p className="text-muted-foreground text-sm leading-6">
          {lt('readOnlyVersion')}
        </p>
        <fieldset disabled={busy} className="space-y-5">
          <form.Field name="name">
            {(field) => <TextField field={field} label={lt('name')} required />}
          </form.Field>
          <NameTranslations
            title={lt('workflowNameTranslations')}
            value={nameTranslations}
            onChange={setNameTranslations}
          />
          <p className="text-muted-foreground text-sm leading-6">
            {lt('routeOrder')}
          </p>
          {routes.map((route, routeIndex) => (
            <section
              key={routeIndex}
              className="bg-muted/20 space-y-4 rounded-xl border p-4"
            >
              {shadowedRoutes[routeIndex] !== null && (
                <p
                  role="status"
                  className="rounded-lg border border-amber-500/40 p-3 text-sm"
                >
                  {m['hr.leaveManagement.workflow.shadowedRoute']({
                    current: String(routeIndex + 1),
                    earlier: String(shadowedRoutes[routeIndex]! + 1),
                  })}
                </p>
              )}
              {shadowedRoutes[routeIndex] === null &&
                jointlyShadowedRoutes[routeIndex] && (
                  <p
                    role="status"
                    className="rounded-lg border border-amber-500/40 p-3 text-sm"
                  >
                    {m['hr.leaveManagement.workflow.jointlyShadowedRoute']({
                      current: String(routeIndex + 1),
                      earlier: jointlyShadowedRoutes[routeIndex]!.map(
                        (index) => index + 1
                      ).join(', '),
                    })}
                  </p>
                )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold">
                  {lt('route')} {routeIndex + 1}
                  {routeIndex === routes.length - 1 && (
                    <span className="text-muted-foreground ml-2 text-sm font-normal">
                      {lt('workflow.fallback')}
                    </span>
                  )}
                </h4>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={lt('moveUp')}
                    disabled={
                      routeIndex === 0 || routeIndex === routes.length - 1
                    }
                    onClick={() => setRoutes(move(routes, routeIndex, -1))}
                  >
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={lt('moveDown')}
                    disabled={routeIndex >= routes.length - 2}
                    onClick={() => setRoutes(move(routes, routeIndex, 1))}
                  >
                    <ArrowDown className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={lt('remove')}
                    disabled={routeIndex === routes.length - 1}
                    onClick={() =>
                      setRoutes(routes.filter((_, i) => i !== routeIndex))
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
              <Field label={lt('routeName')}>
                <Input
                  value={route.name}
                  maxLength={100}
                  required
                  onChange={(event) =>
                    patchRoute(routeIndex, { name: event.target.value })
                  }
                />
              </Field>
              <NameTranslations
                title={lt('routeNameTranslations')}
                value={route.nameTranslations}
                onChange={(value) =>
                  patchRoute(routeIndex, { nameTranslations: value })
                }
              />
              {routeIndex === routes.length - 1 ? (
                <p className="text-muted-foreground text-sm leading-6">
                  {lt('workflow.fallbackHelp')}
                </p>
              ) : (
                <>
                  <WorkflowConditions
                    value={route.applicant}
                    configuration={configuration}
                    onChange={(applicant) =>
                      patchRoute(routeIndex, { applicant })
                    }
                  />
                  <fieldset className="space-y-2">
                    <legend className="mb-2 text-sm font-medium">
                      {t('leave.typeLabel')}{' '}
                      <span className="text-muted-foreground font-normal">
                        · {lt('anyType')}
                      </span>
                    </legend>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {(
                        ['annual', 'sick', 'unpaid', 'other'] as LeaveType[]
                      ).map((type) => (
                        <Toggle
                          key={type}
                          label={t('leave.type.' + type)}
                          checked={route.leaveTypes.includes(type)}
                          onChange={(checked) =>
                            patchRoute(routeIndex, {
                              leaveTypes: checked
                                ? [...route.leaveTypes, type]
                                : route.leaveTypes.filter(
                                    (value) => value !== type
                                  ),
                            })
                          }
                        />
                      ))}
                    </div>
                  </fieldset>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {(['minMinutes', 'maxMinutes'] as const).map((name) => (
                      <Field
                        key={name}
                        label={lt(name)}
                        hint={lt('optionalLimit')}
                      >
                        <Input
                          type="number"
                          min={1}
                          max={44640}
                          step={1}
                          value={route[name] ?? ''}
                          onChange={(event) =>
                            patchRoute(routeIndex, {
                              [name]:
                                event.target.value === ''
                                  ? undefined
                                  : Number(event.target.value),
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                </>
              )}
              <ol className="space-y-4">
                {route.steps.map((step, stepIndex) => (
                  <li
                    key={stepIndex}
                    className="bg-card space-y-4 rounded-lg border p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm">
                        {lt('step')} {stepIndex + 1}
                      </strong>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={lt('moveUp')}
                          disabled={stepIndex === 0}
                          onClick={() =>
                            patchRoute(routeIndex, {
                              steps: move(route.steps, stepIndex, -1),
                            })
                          }
                        >
                          <ArrowUp className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={lt('moveDown')}
                          disabled={stepIndex === route.steps.length - 1}
                          onClick={() =>
                            patchRoute(routeIndex, {
                              steps: move(route.steps, stepIndex, 1),
                            })
                          }
                        >
                          <ArrowDown className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={lt('remove')}
                          disabled={route.steps.length === 1}
                          onClick={() =>
                            patchRoute(routeIndex, {
                              steps: route.steps.filter(
                                (_, i) => i !== stepIndex
                              ),
                            })
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </div>
                    <div className="grid gap-4 lg:grid-cols-3">
                      <Field label={lt('stepName')}>
                        <Input
                          value={step.name}
                          maxLength={100}
                          required
                          onChange={(event) =>
                            patchStep(routeIndex, stepIndex, {
                              name: event.target.value,
                            })
                          }
                        />
                      </Field>
                      <Field label={lt('mode')}>
                        <select
                          className={selectClass}
                          value={step.mode}
                          onChange={(event) =>
                            patchStep(routeIndex, stepIndex, {
                              mode: event.target.value as 'all' | 'any',
                            })
                          }
                        >
                          <option value="all">{lt('mode.all')}</option>
                          <option value="any">{lt('mode.any')}</option>
                        </select>
                      </Field>
                      <Field label={lt('approverType')}>
                        <select
                          className={selectClass}
                          value={step.approvers.kind}
                          onChange={(event) =>
                            patchStep(routeIndex, stepIndex, {
                              approvers: {
                                kind: event.target
                                  .value as LeaveWorkflowStep['approvers']['kind'],
                                ...(event.target.value === 'users'
                                  ? { userIds: [] }
                                  : event.target.value === 'roles'
                                    ? { roleIds: [] }
                                    : event.target.value === 'positions'
                                      ? { positionIds: [] }
                                      : {}),
                              },
                            })
                          }
                        >
                          <option value="users">{lt('approver.named')}</option>
                          <option value="hr">{lt('approver.hr')}</option>
                          <option value="foreman">
                            {lt('approver.foreman')}
                          </option>
                          <option value="roles">
                            {lt('workflow.approverRoles')}
                          </option>
                          <option value="positions">
                            {lt('workflow.approverPositions')}
                          </option>
                        </select>
                      </Field>
                    </div>
                    <WorkflowApproverSelectors
                      rule={step.approvers}
                      configuration={configuration}
                      onChange={(approvers) =>
                        patchStep(routeIndex, stepIndex, { approvers })
                      }
                    />
                    <NameTranslations
                      title={lt('stepNameTranslations')}
                      value={step.nameTranslations}
                      onChange={(value) =>
                        patchStep(routeIndex, stepIndex, {
                          nameTranslations: value,
                        })
                      }
                    />
                    {step.approvers.kind === 'users' && (
                      <fieldset>
                        <legend className="mb-2 text-sm font-medium">
                          {lt('approvers')}
                        </legend>
                        {step.approvers.userIds
                          ?.filter(
                            (userId) =>
                              !configuration.approvers.some(
                                (person) => person.userId === userId
                              )
                          )
                          .map((userId) => (
                            <div
                              key={userId}
                              className="text-destructive mb-2 rounded-md border p-3"
                            >
                              <Toggle
                                label={lt('unavailableApprover')}
                                checked
                                onChange={() =>
                                  patchStep(routeIndex, stepIndex, {
                                    approvers: {
                                      kind: 'users',
                                      userIds: step.approvers.userIds?.filter(
                                        (id) => id !== userId
                                      ),
                                    },
                                  })
                                }
                              />
                            </div>
                          ))}
                        {!configuration.approvers.length ? (
                          <Empty>{lt('noApprovers')}</Empty>
                        ) : (
                          <div className="grid max-h-60 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                            {configuration.approvers.map((person) => (
                              <Toggle
                                key={person.userId}
                                label={approverLabels.get(person.userId)!}
                                checked={
                                  step.approvers.userIds?.includes(
                                    person.userId
                                  ) || false
                                }
                                disabled={
                                  !step.approvers.userIds?.includes(
                                    person.userId
                                  ) &&
                                  (step.approvers.userIds?.length || 0) >=
                                    configuration.limits.maxApproversPerStep
                                }
                                onChange={(checked) =>
                                  patchStep(routeIndex, stepIndex, {
                                    approvers: {
                                      kind: 'users',
                                      userIds: checked
                                        ? [
                                            ...(step.approvers.userIds || []),
                                            person.userId,
                                          ]
                                        : step.approvers.userIds?.filter(
                                            (id) => id !== person.userId
                                          ),
                                    },
                                  })
                                }
                              />
                            ))}
                          </div>
                        )}
                      </fieldset>
                    )}
                  </li>
                ))}
              </ol>
              <AddButton
                disabled={route.steps.length >= configuration.limits.maxSteps}
                onClick={() =>
                  patchRoute(routeIndex, { steps: [...route.steps, newStep()] })
                }
              >
                {lt('addStep')}
              </AddButton>
            </section>
          ))}
          <AddButton
            disabled={routes.length >= 8}
            onClick={() =>
              setRoutes([...routes.slice(0, -1), newRoute(), routes.at(-1)!])
            }
          >
            {lt('addRoute')}
          </AddButton>
        </fieldset>
        <p className="text-muted-foreground text-xs leading-5">
          {lt('approvalSafety')}
        </p>
        <ErrorNotice error={error} />
        <Button type="submit" disabled={busy}>
          {lt('saveDraft')}
        </Button>
      </form>
      <form.Subscribe selector={(state) => state.values.name}>
        {(name) => (
          <WorkflowPreview
            companyId={companyId}
            configuration={configuration}
            definition={{
              name,
              nameTranslations: cleanNames(nameTranslations),
              routes: routes.map((route) => ({
                ...route,
                nameTranslations: cleanNames(route.nameTranslations),
                steps: route.steps.map((step) => ({
                  ...step,
                  nameTranslations: cleanNames(step.nameTranslations),
                })),
              })),
              ...(templateOrigin ? { templateOrigin } : {}),
            }}
          />
        )}
      </form.Subscribe>
    </div>
  );
}
