import { Trash2 } from 'lucide-react';

import type {
  LeaveManagementConfiguration,
  LeaveWorkflowRoute,
} from '@/config/hr/leave-management';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import { AddButton, Field, lt, selectClass, Toggle } from './common';
import { leavePersonLabels } from './person-label';

type Applicant = NonNullable<LeaveWorkflowRoute['applicant']>;
type Rule = Applicant['rules'][number];
export const applicantFields: Rule['field'][] = [
  'personId',
  'role',
  'departmentId',
  'positionId',
  'groupId',
  'customRoleId',
];

export function workflowOptions(
  configuration: LeaveManagementConfiguration,
  field: Rule['field']
): Array<{ id: string; name: string }> {
  if (field === 'personId') {
    const labels = leavePersonLabels(configuration.people);
    return configuration.people.map((person) => ({
      ...person,
      name: labels.get(person.id)!,
    }));
  }
  const options = configuration.workflowOptions;
  if (!options) return [];
  if (field === 'role')
    return options.roles.map((role) => ({
      ...role,
      name: t('role.' + role.id),
    }));
  const translated = (rows: typeof options.departments) =>
    rows.map((row) => ({
      ...row,
      name: configuredText(row.name, row.nameTranslations, getLocale()),
    }));
  if (field === 'departmentId') return translated(options.departments);
  if (field === 'positionId') return translated(options.positions);
  if (field === 'groupId') return translated(options.groups);
  return options.customRoles;
}

export function workflowValues(
  configuration: LeaveManagementConfiguration,
  field: string,
  values: string[]
) {
  if (field === 'leaveType')
    return values.length
      ? values.map((value) => t('leave.type.' + value)).join(', ')
      : lt('anyType');
  if (!applicantFields.includes(field as Rule['field']))
    return values.join(', ');
  const options = workflowOptions(configuration, field as Rule['field']);
  return values
    .map(
      (value) =>
        options.find((option) => option.id === value)?.name ??
        lt('workflow.unavailableValue')
    )
    .join(', ');
}

export function WorkflowConditions({
  value,
  configuration,
  onChange,
}: {
  value?: Applicant;
  configuration: LeaveManagementConfiguration;
  onChange: (value: Applicant | undefined) => void;
}) {
  const availableFields = applicantFields.filter(
    (field) =>
      field !== 'customRoleId' ||
      !!configuration.workflowOptions?.customRoles.length
  );
  const nextField = (['role', ...availableFields] as Rule['field'][]).find(
    (field) => !value?.rules.some((rule) => rule.field === field)
  );
  const update = (index: number, rule: Rule) =>
    onChange({
      mode: value?.mode ?? 'all',
      rules: (value?.rules ?? []).map((current, i) =>
        i === index ? rule : current
      ),
    });
  return (
    <fieldset className="space-y-3 rounded-lg border p-3">
      <legend className="px-1 text-sm font-semibold">
        {lt('workflow.applicant')}
      </legend>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('workflow.conditionHelp')}
      </p>
      {!value ? (
        <p className="text-sm">{lt('workflow.allApplicants')}</p>
      ) : (
        <>
          <Field label={lt('workflow.combine')}>
            <select
              className={selectClass}
              value={value.mode}
              onChange={(event) =>
                onChange({
                  ...value,
                  mode: event.target.value as Applicant['mode'],
                })
              }
            >
              <option value="all">{lt('workflow.allRules')}</option>
              <option value="any">{lt('workflow.anyRule')}</option>
            </select>
          </Field>
          {value.rules.map((rule, index) => {
            const options = workflowOptions(configuration, rule.field);
            const missing = rule.values.filter(
              (id) => !options.some((option) => option.id === id)
            );
            return (
              <div
                key={index}
                className="bg-background space-y-3 rounded-md border p-3"
              >
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field label={lt('workflow.attribute')}>
                      <select
                        className={selectClass}
                        value={rule.field}
                        onChange={(event) =>
                          update(index, {
                            field: event.target.value as Rule['field'],
                            values: [],
                          })
                        }
                      >
                        {applicantFields
                          .filter(
                            (field) =>
                              field === rule.field ||
                              (availableFields.includes(field) &&
                                !value.rules.some(
                                  (other) => other.field === field
                                ))
                          )
                          .map((field) => (
                            <option key={field} value={field}>
                              {lt('workflow.field.' + field)}
                            </option>
                          ))}
                      </select>
                    </Field>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={lt('workflow.removeCondition')}
                    onClick={() => {
                      const rules = value.rules.filter((_, i) => i !== index);
                      onChange(rules.length ? { ...value, rules } : undefined);
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-medium">
                    {lt('workflow.anyValue')}
                  </legend>
                  {!options.length && (
                    <p className="text-muted-foreground text-sm">
                      {lt('workflow.noValues')}
                    </p>
                  )}
                  <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
                    {options.map((option) => (
                      <Toggle
                        key={option.id}
                        label={option.name}
                        checked={rule.values.includes(option.id)}
                        disabled={
                          !rule.values.includes(option.id) &&
                          rule.values.length >= 50
                        }
                        onChange={(checked) =>
                          update(index, {
                            ...rule,
                            values: checked
                              ? [...rule.values, option.id]
                              : rule.values.filter((id) => id !== option.id),
                          })
                        }
                      />
                    ))}
                    {missing.map((id) => (
                      <div key={id} className="text-destructive">
                        <Toggle
                          label={lt('workflow.unavailableValue')}
                          checked
                          onChange={() =>
                            update(index, {
                              ...rule,
                              values: rule.values.filter(
                                (value) => value !== id
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </fieldset>
              </div>
            );
          })}
        </>
      )}
      <AddButton
        disabled={!nextField}
        onClick={() =>
          onChange({
            mode: value?.mode ?? 'all',
            rules: [...(value?.rules ?? []), { field: nextField!, values: [] }],
          })
        }
      >
        {lt('workflow.addCondition')}
      </AddButton>
    </fieldset>
  );
}

export function WorkflowRouteSummary({
  route,
  configuration,
}: {
  route: LeaveWorkflowRoute;
  configuration: LeaveManagementConfiguration;
}) {
  return (
    <div className="text-muted-foreground space-y-1 text-xs leading-5">
      <p>
        {route.leaveTypes.length
          ? route.leaveTypes.map((type) => t('leave.type.' + type)).join(', ')
          : lt('anyType')}
        {route.minMinutes !== undefined && (
          <>
            {' '}
            · {lt('minMinutes')}: {route.minMinutes}
          </>
        )}
        {route.maxMinutes !== undefined && (
          <>
            {' '}
            · {lt('maxMinutes')}: {route.maxMinutes}
          </>
        )}
      </p>
      {route.applicant ? (
        <>
          <p>
            {lt(
              route.applicant.mode === 'all'
                ? 'workflow.allRules'
                : 'workflow.anyRule'
            )}
          </p>
          <ul className="space-y-1">
            {route.applicant.rules.map((rule, index) => (
              <li key={index}>
                {lt('workflow.field.' + rule.field)}:{' '}
                {workflowValues(configuration, rule.field, rule.values)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{lt('workflow.allApplicants')}</p>
      )}
    </div>
  );
}
