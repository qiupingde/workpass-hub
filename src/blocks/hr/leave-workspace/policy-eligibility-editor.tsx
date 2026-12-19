import type { LeaveEligibility } from '@/config/hr/leave-eligibility';
import type { LeaveManagementConfiguration } from '@/config/hr/leave-management';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Input } from '@/components/ui/input';

import { Field, lt, selectClass, Toggle } from './common';
import { leavePersonLabels } from './person-label';

export const unrestrictedEligibility = (): LeaveEligibility => ({
  mode: 'all',
  personIds: [],
  departmentIds: [],
  positionIds: [],
  requireEmployment: false,
  waitingDays: 0,
});

export function PolicyEligibilityEditor({
  configuration,
  enabled,
  setEnabled,
  value,
  onChange,
}: {
  configuration: LeaveManagementConfiguration;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  value: LeaveEligibility;
  onChange: (value: LeaveEligibility) => void;
}) {
  const personLabels = leavePersonLabels(configuration.people);
  const dimensions = [
    {
      key: 'personIds' as const,
      field: 'personId',
      options: configuration.people,
    },
    {
      key: 'departmentIds' as const,
      field: 'departmentId',
      options: configuration.workflowOptions?.departments ?? [],
    },
    {
      key: 'positionIds' as const,
      field: 'positionId',
      options: configuration.workflowOptions?.positions ?? [],
    },
  ];
  return (
    <fieldset className="space-y-4 rounded-lg border p-4">
      <legend className="px-1 font-medium">{lt('eligibilityTitle')}</legend>
      <p className="text-muted-foreground text-sm">{lt('eligibilityHint')}</p>
      <Toggle
        label={lt('eligibilityTitle')}
        checked={enabled}
        onChange={setEnabled}
      />
      {enabled && (
        <>
          <Field label={lt('workflow.combine')}>
            <select
              className={selectClass}
              value={value.mode}
              onChange={(e) =>
                onChange({ ...value, mode: e.target.value as 'all' | 'any' })
              }
            >
              <option value="all">{lt('workflow.allRules')}</option>
              <option value="any">{lt('workflow.anyRule')}</option>
            </select>
          </Field>
          {dimensions.map(({ key, field, options }) => (
            <Field
              key={key}
              label={lt('workflow.field.' + field)}
              hint={lt('workflow.anyValue')}
            >
              <select
                multiple
                className={selectClass + ' min-h-24'}
                value={value[key]}
                onChange={(e) =>
                  onChange({
                    ...value,
                    [key]: Array.from(
                      e.currentTarget.selectedOptions,
                      (option) => option.value
                    ),
                  })
                }
              >
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {field === 'personId'
                      ? personLabels.get(option.id)
                      : configuredText(
                          option.name,
                          'nameTranslations' in option
                            ? option.nameTranslations
                            : undefined,
                          getLocale()
                        )}
                  </option>
                ))}
              </select>
              {value[key].some(
                (id) => !options.some((option) => option.id === id)
              ) && <span role="alert">{lt('workflow.unavailableValue')}</span>}
            </Field>
          ))}
          <Toggle
            label={lt('eligibilityEmployment')}
            checked={value.requireEmployment}
            onChange={(checked) =>
              onChange({
                ...value,
                requireEmployment: checked,
                waitingDays: checked ? value.waitingDays : 0,
              })
            }
          />
          <p className="text-muted-foreground text-sm">
            {lt('eligibilityEmploymentHelp')}
          </p>
          {value.requireEmployment && (
            <Field label={lt('eligibilityWaitingDays')}>
              <Input
                type="number"
                min={0}
                max={3650}
                step={1}
                required
                value={value.waitingDays}
                onChange={(e) =>
                  onChange({ ...value, waitingDays: Number(e.target.value) })
                }
              />
            </Field>
          )}
        </>
      )}
    </fieldset>
  );
}
