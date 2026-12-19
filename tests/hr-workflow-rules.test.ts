import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  LeaveApplicantConditions,
  LeaveApplicantFacts,
  LeaveWorkflowDefinition,
  LeaveWorkflowRoute,
} from '../src/config/hr/leave-management';
import {
  instantiateLeaveWorkflowTemplate,
  LEAVE_WORKFLOW_TEMPLATES,
} from '../src/config/hr/leave-workflow-templates';
import {
  matchWorkflowRoute,
  workflowMatchForEmployee,
} from '../src/modules/hr/leave-management/workflow-rules';

const facts: LeaveApplicantFacts = {
  personId: 'person-a',
  role: ['employee'],
  departmentId: ['department-a'],
  positionId: ['position-a'],
  groupId: ['group-a', 'group-b'],
  customRoleId: ['role-a'],
};
const step = {
  name: 'HR',
  mode: 'any' as const,
  approvers: { kind: 'hr' as const },
};
const route = (
  name: string,
  patch: Partial<LeaveWorkflowRoute> = {}
): LeaveWorkflowRoute => ({
  name,
  leaveTypes: [],
  steps: [step],
  ...patch,
});
const definition = (
  ...routes: LeaveWorkflowRoute[]
): LeaveWorkflowDefinition => ({ name: 'Test', routes });
const applicant = (
  mode: 'all' | 'any',
  rules: LeaveApplicantConditions['rules']
): LeaveApplicantConditions => ({ mode, rules });
const request = { leaveType: 'annual' as const, durationMinutes: 480 };

test('legacy type and inclusive duration rules retain first-match order', () => {
  const first = route('First', {
    leaveTypes: ['annual'],
    minMinutes: 480,
    maxMinutes: 480,
  });
  const fallback = route('Fallback');
  const result = matchWorkflowRoute(
    definition(first, route('Also eligible'), fallback),
    request,
    facts
  );
  assert.equal(result.route, first);
  assert.equal(result.match?.routeIndex, 1);
  assert.equal(result.match?.fallback, false);
  assert.deepEqual(
    result.match?.conditions.map((condition) => condition.field),
    ['leaveType', 'minMinutes', 'maxMinutes']
  );
  assert.ok(result.match?.conditions.every((condition) => condition.matched));
  assert.equal(
    matchWorkflowRoute(
      definition(first, fallback),
      { ...request, durationMinutes: 481 },
      facts
    ).route,
    fallback
  );
  assert.equal(
    matchWorkflowRoute(
      definition(first, fallback),
      { ...request, leaveType: 'sick' },
      facts
    ).route,
    fallback
  );
});

test('AND combines fields while each condition accepts any configured value', () => {
  const specific = route('Named department employee', {
    applicant: applicant('all', [
      { field: 'personId', values: ['person-b', 'person-a'] },
      { field: 'role', values: ['foreman', 'employee'] },
      { field: 'departmentId', values: ['department-a'] },
    ]),
  });
  const fallback = route('Fallback');
  const flow = definition(specific, fallback);
  assert.equal(matchWorkflowRoute(flow, request, facts).route, specific);
  const missingDepartment = { ...facts, departmentId: [] };
  const result = matchWorkflowRoute(flow, request, missingDepartment);
  assert.equal(result.route, fallback);
  assert.equal(result.match?.routeIndex, 2);
  assert.equal(result.match?.fallback, true);
});

test('OR accepts one applicant condition but never bypasses type or duration', () => {
  const specific = route('Either condition', {
    leaveTypes: ['annual'],
    maxMinutes: 480,
    applicant: applicant('any', [
      { field: 'personId', values: ['different-person'] },
      { field: 'role', values: ['employee'] },
    ]),
  });
  const fallback = route('Fallback');
  const flow = definition(specific, fallback);
  const match = matchWorkflowRoute(flow, request, facts).match;
  assert.equal(match?.routeName, specific.name);
  assert.equal(match?.mode, 'any');
  assert.equal(
    match?.conditions.find((condition) => condition.field === 'personId')
      ?.matched,
    false
  );
  assert.equal(
    match?.conditions.find((condition) => condition.field === 'role')?.matched,
    true
  );
  assert.equal(
    matchWorkflowRoute(flow, { ...request, leaveType: 'sick' }, facts).route,
    fallback
  );
  assert.equal(
    matchWorkflowRoute(flow, { ...request, durationMinutes: 481 }, facts).route,
    fallback
  );
});

test('department, position, employee group and custom role use actual tenant fact IDs', () => {
  const constrained = route('Organisation match', {
    applicant: applicant('all', [
      { field: 'departmentId', values: ['department-a'] },
      { field: 'positionId', values: ['position-a'] },
      { field: 'groupId', values: ['group-b'] },
      { field: 'customRoleId', values: ['role-a'] },
    ]),
  });
  const fallback = route('Fallback');
  const flow = definition(constrained, fallback);
  assert.equal(matchWorkflowRoute(flow, request, facts).route, constrained);
  assert.equal(
    matchWorkflowRoute(flow, request, {
      ...facts,
      customRoleId: ['role-from-another-tenant'],
    }).route,
    fallback
  );
  for (const field of [
    'departmentId',
    'positionId',
    'groupId',
    'customRoleId',
  ] as const)
    assert.equal(
      matchWorkflowRoute(flow, request, { ...facts, [field]: [] }).route,
      fallback
    );
});

test('role matching accepts multiple actual memberships and does not select the operator implicitly', () => {
  const manager = route('Managers', {
    applicant: applicant('all', [{ field: 'role', values: ['admin'] }]),
  });
  const fallback = route('Fallback');
  const flow = definition(manager, fallback);
  assert.equal(matchWorkflowRoute(flow, request, facts).route, fallback);
  assert.equal(
    matchWorkflowRoute(flow, request, { ...facts, role: ['employee', 'admin'] })
      .route,
    manager
  );
});

test('missing attributes and empty malformed conditions never turn into unconditional approval', () => {
  const fallback = route('Fallback');
  for (const mode of ['all', 'any'] as const) {
    const empty = route('Empty condition', { applicant: applicant(mode, []) });
    assert.equal(
      matchWorkflowRoute(definition(empty, fallback), request, facts).route,
      fallback
    );
    const missing = route('Missing attribute', {
      applicant: applicant(mode, [
        { field: 'departmentId', values: ['department-a'] },
      ]),
    });
    assert.equal(
      matchWorkflowRoute(definition(missing, fallback), request, {
        ...facts,
        departmentId: [],
      }).route,
      fallback
    );
  }
  assert.deepEqual(
    matchWorkflowRoute(
      definition(route('Restricted', { leaveTypes: ['sick'] })),
      request,
      facts
    ),
    {}
  );
  for (const durationMinutes of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
    assert.deepEqual(
      matchWorkflowRoute(
        definition(fallback),
        { ...request, durationMinutes },
        facts
      ),
      {}
    );
});

test('explanations are stable copies and matching does not mutate workflow or server facts', () => {
  const flow = definition(
    route('Group', {
      applicant: applicant('all', [{ field: 'groupId', values: ['group-b'] }]),
    }),
    route('Fallback')
  );
  const unsorted = { ...facts, groupId: ['group-b', 'group-a', 'group-b'] };
  const originalFlow = structuredClone(flow),
    originalFacts = structuredClone(unsorted);
  const match = matchWorkflowRoute(flow, request, unsorted).match!;
  assert.deepEqual(
    match.conditions.find((condition) => condition.field === 'groupId')?.actual,
    ['group-a', 'group-b']
  );
  match.conditions[0].values.push('sick');
  assert.deepEqual(flow, originalFlow);
  assert.deepEqual(unsorted, originalFacts);
});

test('template instances are independent definitions with explicit final fallback and approval stages', () => {
  assert.deepEqual(
    LEAVE_WORKFLOW_TEMPLATES.map((template) => template.id),
    ['hr-simple', 'supervisor-hr', 'role-duration']
  );
  for (const template of LEAVE_WORKFLOW_TEMPLATES) {
    const first = instantiateLeaveWorkflowTemplate(template.id);
    const second = instantiateLeaveWorkflowTemplate(template.id);
    assert.deepEqual(first, template.definition);
    assert.notEqual(first, template.definition);
    assert.notEqual(first.routes, second.routes);
    assert.ok(first.routes.every((entry) => entry.steps.length > 0));
    const last = first.routes.at(-1)!;
    assert.deepEqual(last.leaveTypes, []);
    assert.equal(last.minMinutes, undefined);
    assert.equal(last.maxMinutes, undefined);
    assert.equal(last.applicant, undefined);
    first.routes[0].steps[0].name = 'Tenant customisation';
    assert.notEqual(second.routes[0].steps[0].name, 'Tenant customisation');
    assert.notEqual(
      template.definition.routes[0].steps[0].name,
      'Tenant customisation'
    );
  }
  assert.throws(
    () => instantiateLeaveWorkflowTemplate('unknown'),
    /Unknown leave workflow template/
  );
});

test('role-duration template selects short employee, long employee and other-role routes', () => {
  const flow = instantiateLeaveWorkflowTemplate('role-duration');
  assert.equal(matchWorkflowRoute(flow, request, facts).match?.routeIndex, 1);
  assert.equal(
    matchWorkflowRoute(flow, { ...request, durationMinutes: 481 }, facts).match
      ?.routeIndex,
    2
  );
  assert.equal(
    matchWorkflowRoute(flow, request, { ...facts, role: ['hr'] }).match
      ?.routeIndex,
    3
  );
});

test('employee match explanation never reveals unrelated employee or organization allow-list IDs', () => {
  const match = {
    routeIndex: 1,
    routeName: 'Named route',
    fallback: false,
    mode: 'any' as const,
    conditions: [
      {
        field: 'personId',
        values: ['person-a', 'person-secret'],
        actual: ['person-a'],
        matched: true,
      },
      {
        field: 'groupId',
        values: ['group-secret'],
        actual: [],
        matched: false,
      },
      { field: 'minMinutes', values: ['480'], actual: ['960'], matched: true },
    ],
  };
  const projected = workflowMatchForEmployee(match);
  assert.deepEqual(projected.conditions[0].values, ['person-a']);
  assert.deepEqual(projected.conditions[1].values, []);
  assert.deepEqual(projected.conditions[2].values, ['480']);
  assert.deepEqual(match.conditions[0].values, ['person-a', 'person-secret']);
});
