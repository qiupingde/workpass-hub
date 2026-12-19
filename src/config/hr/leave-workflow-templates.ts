import type {
  LeaveWorkflowDefinition,
  LeaveWorkflowStep,
  LeaveWorkflowTemplate,
} from './leave-management';

const hrStep = (): LeaveWorkflowStep => ({
  name: 'HR approval',
  mode: 'any',
  approvers: { kind: 'hr' },
});
const supervisorStep = (): LeaveWorkflowStep => ({
  name: 'Supervisor approval',
  mode: 'any',
  approvers: { kind: 'foreman' },
});

/** Editable starting points only. No approvers, balances, or published version
 * are created by this catalog. Publishing must validate tenant eligibility. */
export const LEAVE_WORKFLOW_TEMPLATES: readonly LeaveWorkflowTemplate[] = [
  {
    id: 'hr-simple',
    version: 1,
    name: 'Simple HR approval',
    description:
      'One HR stage for every request. Requires an eligible non-self HR approver.',
    definition: {
      templateOrigin: { id: 'hr-simple', version: 1 },
      name: 'Simple HR approval',
      routes: [{ name: 'All employees', leaveTypes: [], steps: [hrStep()] }],
    },
  },
  {
    id: 'supervisor-hr',
    version: 1,
    name: 'Supervisor then HR',
    description:
      'Assigned supervisor approval followed by HR. Requires supervisor assignments covering every requested date.',
    definition: {
      templateOrigin: { id: 'supervisor-hr', version: 1 },
      name: 'Supervisor then HR',
      routes: [
        {
          name: 'All employees',
          leaveTypes: [],
          steps: [supervisorStep(), hrStep()],
        },
      ],
    },
  },
  {
    id: 'role-duration',
    version: 1,
    name: 'Role and duration branches',
    description:
      'Employees requesting up to 480 minutes use supervisor approval. Longer employee requests use supervisor then HR. Other roles use HR.',
    definition: {
      templateOrigin: { id: 'role-duration', version: 1 },
      name: 'Role and duration branches',
      routes: [
        {
          name: 'Employee requests up to 480 minutes',
          leaveTypes: [],
          maxMinutes: 480,
          applicant: {
            mode: 'all',
            rules: [{ field: 'role', values: ['employee'] }],
          },
          steps: [supervisorStep()],
        },
        {
          name: 'Other employee requests',
          leaveTypes: [],
          applicant: {
            mode: 'all',
            rules: [{ field: 'role', values: ['employee'] }],
          },
          steps: [supervisorStep(), hrStep()],
        },
        { name: 'Other applicants', leaveTypes: [], steps: [hrStep()] },
      ],
    },
  },
];

export function instantiateLeaveWorkflowTemplate(
  id: string
): LeaveWorkflowDefinition {
  const template = LEAVE_WORKFLOW_TEMPLATES.find((entry) => entry.id === id);
  if (!template) throw new Error('Unknown leave workflow template.');
  return structuredClone(template.definition);
}
