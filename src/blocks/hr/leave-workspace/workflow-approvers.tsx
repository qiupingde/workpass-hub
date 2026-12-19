import type {
  LeaveApproverRule,
  LeaveManagementConfiguration,
} from '@/config/hr/leave-management';

import { lt, Toggle } from './common';
import { workflowOptions } from './workflow-conditions';

/** Selector values are configuration only; the server resolves current eligible members. */
export function WorkflowApproverSelectors({
  rule,
  configuration,
  onChange,
}: {
  rule: LeaveApproverRule;
  configuration: LeaveManagementConfiguration;
  onChange: (rule: LeaveApproverRule) => void;
}) {
  if (rule.kind !== 'roles' && rule.kind !== 'positions') return null;
  const key = rule.kind === 'roles' ? 'roleIds' : 'positionIds';
  const values = rule[key] ?? [];
  const options = workflowOptions(
    configuration,
    rule.kind === 'roles' ? 'role' : 'positionId'
  );
  const patch = (next: string[]) => onChange({ kind: rule.kind, [key]: next });
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">
        {lt(
          rule.kind === 'roles'
            ? 'workflow.approverRoles'
            : 'workflow.approverPositions'
        )}
      </legend>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('workflow.selectorHelp')}
      </p>
      {!options.length && (
        <p className="text-muted-foreground text-sm">
          {lt('workflow.noValues')}
        </p>
      )}
      <div className="grid max-h-60 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
        {options.map((option) => (
          <Toggle
            key={option.id}
            label={option.name}
            checked={values.includes(option.id)}
            disabled={!values.includes(option.id) && values.length >= 20}
            onChange={(checked) =>
              patch(
                checked
                  ? [...values, option.id]
                  : values.filter((id) => id !== option.id)
              )
            }
          />
        ))}
        {values
          .filter((id) => !options.some((option) => option.id === id))
          .map((id) => (
            <div key={id} className="text-destructive">
              <Toggle
                label={lt('workflow.unavailableValue')}
                checked
                onChange={() => patch(values.filter((value) => value !== id))}
              />
            </div>
          ))}
      </div>
    </fieldset>
  );
}
