import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LeaveWorkflowRoute } from '../src/config/hr/leave-management';
import {
  isUnconditionalLeaveRoute,
  jointlyShadowedLeaveRoutes,
  shadowedLeaveRoutes,
} from '../src/config/hr/leave-workflow-shadow';
import { matchWorkflowRoute } from '../src/modules/hr/leave-management/workflow-rules';
import { hrDictionary } from '../src/server/hr/localized-text';

const base = (
  change: Partial<LeaveWorkflowRoute> = {}
): LeaveWorkflowRoute => ({
  name: 'Synthetic',
  leaveTypes: [],
  steps: [{ name: 'Review', mode: 'any', approvers: { kind: 'hr' } }],
  ...change,
});

test('detects combined coverage across types and overlapping duration bands without guessing gaps', () => {
  const annual = base({
    leaveTypes: ['annual'],
    minMinutes: 1,
    maxMinutes: 480,
  });
  const annualLong = base({
    leaveTypes: ['annual'],
    minMinutes: 480,
    maxMinutes: 960,
  });
  const sick = base({ leaveTypes: ['sick'], minMinutes: 1, maxMinutes: 960 });
  const both = base({
    leaveTypes: ['annual', 'sick'],
    minMinutes: 1,
    maxMinutes: 960,
  });
  assert.deepEqual(
    jointlyShadowedLeaveRoutes([annual, annualLong, sick, both]),
    [null, null, null, [0, 1, 2]]
  );
  assert.equal(
    jointlyShadowedLeaveRoutes([
      annual,
      { ...annualLong, minMinutes: 481 },
      sick,
      both,
    ])[3],
    null
  );
  const restricted = {
    ...sick,
    applicant: {
      mode: 'all' as const,
      rules: [{ field: 'role' as const, values: ['employee'] }],
    },
  };
  assert.equal(
    jointlyShadowedLeaveRoutes([annual, annualLong, restricted, both])[3],
    null
  );
});

test('every combined warning agrees with actual first-match behavior for synthetic applicants and fractional durations', () => {
  const candidates = [
    base({ leaveTypes: ['annual'], minMinutes: 1, maxMinutes: 480 }),
    base({ leaveTypes: ['annual'], minMinutes: 480, maxMinutes: 960 }),
    base({ leaveTypes: ['sick'], minMinutes: 1, maxMinutes: 960 }),
    base({ leaveTypes: ['annual', 'sick'], minMinutes: 1, maxMinutes: 960 }),
    base({
      applicant: {
        mode: 'all',
        rules: [{ field: 'role', values: ['employee'] }],
      },
      maxMinutes: 960,
    }),
    base({ minMinutes: 960 }),
  ];
  let proven = 0;
  for (const a of candidates)
    for (const b of candidates)
      for (const c of candidates)
        for (const current of candidates) {
          const routes = [a, b, c, current];
          if (!jointlyShadowedLeaveRoutes(routes)[3]) continue;
          proven++;
          for (const role of [
            [],
            ['employee'],
            ['manager'],
            ['employee', 'manager'],
          ])
            for (const leaveType of [
              'annual',
              'sick',
              'unpaid',
              'other',
            ] as const)
              for (const durationMinutes of [
                1, 120, 479.5, 480, 480.5, 960, 961, 50000,
              ]) {
                const facts = {
                  personId: 'synthetic',
                  role,
                  departmentId: [],
                  positionId: [],
                  groupId: [],
                  customRoleId: [],
                };
                const input = { leaveType, durationMinutes };
                if (
                  matchWorkflowRoute(
                    { name: 'current', routes: [current] },
                    input,
                    facts
                  ).route
                )
                  assert.ok(
                    matchWorkflowRoute(
                      { name: 'earlier', routes: [a, b, c] },
                      input,
                      facts
                    ).route
                  );
              }
        }
  assert.ok(proven > 0);
});

test('finds branches fully covered by a previous type and duration range', () => {
  const routes = [
    base({ leaveTypes: ['annual', 'sick'], minMinutes: 60, maxMinutes: 960 }),
    base({ leaveTypes: ['annual'], minMinutes: 120, maxMinutes: 480 }),
    base({ leaveTypes: ['unpaid'], minMinutes: 120, maxMinutes: 480 }),
    base(),
  ];
  assert.deepEqual(shadowedLeaveRoutes(routes), [null, 0, null, null]);
  assert.deepEqual(
    shadowedLeaveRoutes([routes[1]!, routes[0]!, routes[2]!, routes[3]!]),
    [null, null, null, null]
  );
});
test('does not claim coverage when applicant, type or duration may differ', () => {
  const targeted = base({
    applicant: {
      mode: 'all',
      rules: [{ field: 'role', values: ['employee'] }],
    },
    leaveTypes: ['annual'],
  });
  assert.deepEqual(
    shadowedLeaveRoutes([targeted, base({ leaveTypes: ['annual'] })]),
    [null, null]
  );
  assert.deepEqual(
    shadowedLeaveRoutes([
      base({ leaveTypes: ['annual'], maxMinutes: 480 }),
      base({ leaveTypes: ['annual'], maxMinutes: 960 }),
    ]),
    [null, null]
  );
  assert.deepEqual(
    shadowedLeaveRoutes([
      base({ leaveTypes: ['annual'] }),
      base({ leaveTypes: ['annual', 'sick'] }),
    ]),
    [null, null]
  );
});

test('identical applicant predicates reveal a hidden branch without changing matching', () => {
  const broad = base({
    name: 'Broad employee route',
    leaveTypes: ['annual'],
    maxMinutes: 960,
    applicant: {
      mode: 'all',
      rules: [
        { field: 'role', values: ['employee', 'manager'] },
        { field: 'departmentId', values: ['b', 'a'] },
      ],
    },
  });
  const short = base({
    name: 'Short employee route',
    leaveTypes: ['annual'],
    maxMinutes: 480,
    applicant: {
      mode: 'all',
      rules: [
        { field: 'departmentId', values: ['a', 'b', 'a'] },
        { field: 'role', values: ['manager', 'employee'] },
      ],
    },
  });
  const definition = { name: 'Synthetic', routes: [broad, short, base()] };
  assert.deepEqual(shadowedLeaveRoutes(definition.routes), [null, 0, null]);
  assert.equal(
    matchWorkflowRoute(
      definition,
      { leaveType: 'annual', durationMinutes: 480 },
      {
        personId: 'synthetic',
        role: ['employee'],
        departmentId: ['a'],
        positionId: [],
        groupId: [],
        customRoleId: [],
      }
    ).route?.name,
    'Broad employee route'
  );
  assert.deepEqual(
    shadowedLeaveRoutes([
      broad,
      { ...short, applicant: { ...short.applicant!, mode: 'any' } },
    ]),
    [null, null]
  );
  assert.deepEqual(shadowedLeaveRoutes([broad, base()]), [null, null]);
});
test('all explicit leave types without applicant or duration restrictions are unconditional', () => {
  assert.equal(isUnconditionalLeaveRoute(base()), true);
  assert.equal(
    isUnconditionalLeaveRoute(
      base({ leaveTypes: ['annual', 'sick', 'unpaid', 'other'] })
    ),
    true
  );
  assert.equal(
    isUnconditionalLeaveRoute(
      base({ leaveTypes: ['annual', 'sick', 'unpaid'] })
    ),
    false
  );
  assert.equal(isUnconditionalLeaveRoute(base({ minMinutes: 1 })), false);
  assert.equal(
    isUnconditionalLeaveRoute(
      base({
        applicant: {
          mode: 'any',
          rules: [{ field: 'role', values: ['employee'] }],
        },
      })
    ),
    false
  );
});
test('each supported language can identify both branch numbers in the warning', () => {
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'my',
    'ta',
  ] as const) {
    const message =
      hrDictionary(locale)['hr.leaveManagement.workflow.shadowedRoute'];
    assert.ok(
      message?.includes('{current}') && message.includes('{earlier}'),
      locale
    );
  }
});

test('a warned branch is bypassed by the actual first-match routing rule', () => {
  const broad = base({
    name: 'Broad',
    leaveTypes: ['annual'],
    maxMinutes: 960,
  });
  const short = base({
    name: 'Short',
    leaveTypes: ['annual'],
    maxMinutes: 480,
  });
  const fallback = base({ name: 'Fallback' });
  const facts = {
    personId: 'synthetic',
    role: ['employee'],
    departmentId: [],
    positionId: [],
    groupId: [],
    customRoleId: [],
  };
  const definition = { name: 'Synthetic', routes: [broad, short, fallback] };
  assert.deepEqual(shadowedLeaveRoutes(definition.routes), [null, 0, null]);
  assert.equal(
    matchWorkflowRoute(
      definition,
      { leaveType: 'annual', durationMinutes: 480 },
      facts
    ).route?.name,
    'Broad'
  );
  definition.routes = [short, broad, fallback];
  assert.deepEqual(shadowedLeaveRoutes(definition.routes), [null, null, null]);
  assert.equal(
    matchWorkflowRoute(
      definition,
      { leaveType: 'annual', durationMinutes: 480 },
      facts
    ).route?.name,
    'Short'
  );
});

test('applicant inclusion detects broader rules without claiming partial overlaps', () => {
  const route = (
    mode: 'all' | 'any',
    rules: NonNullable<LeaveWorkflowRoute['applicant']>['rules']
  ) => base({ applicant: { mode, rules } });
  const broad = route('any', [
    { field: 'role', values: ['employee', 'manager'] },
    { field: 'departmentId', values: ['sales'] },
  ]);
  const employee = route('all', [{ field: 'role', values: ['employee'] }]);
  const finance = route('all', [
    { field: 'departmentId', values: ['finance'] },
  ]);
  assert.deepEqual(shadowedLeaveRoutes([broad, employee, finance]), [
    null,
    0,
    null,
  ]);
  assert.deepEqual(shadowedLeaveRoutes([employee, broad]), [null, null]);
});

test('every reported applicant implication agrees with actual matching across combinations', () => {
  const ruleSets: NonNullable<LeaveWorkflowRoute['applicant']>['rules'][] = [
    [{ field: 'role', values: ['employee'] }],
    [{ field: 'role', values: ['manager'] }],
    [{ field: 'role', values: ['employee', 'manager'] }],
    [{ field: 'departmentId', values: ['sales'] }],
    [{ field: 'departmentId', values: ['finance', 'sales'] }],
    [
      { field: 'role', values: ['employee'] },
      { field: 'departmentId', values: ['sales'] },
    ],
    [
      { field: 'role', values: ['employee', 'manager'] },
      { field: 'departmentId', values: ['finance', 'sales'] },
    ],
  ];
  const routes = (['all', 'any'] as const).flatMap((mode) =>
    ruleSets.map((rules) => base({ applicant: { mode, rules } }))
  );
  const roles = [[], ['employee'], ['manager'], ['employee', 'manager']];
  const departments = [[], ['sales'], ['finance'], ['sales', 'finance']];
  let proven = 0;
  for (const earlier of routes)
    for (const current of routes) {
      if (shadowedLeaveRoutes([earlier, current])[1] !== 0) continue;
      proven++;
      for (const role of roles)
        for (const departmentId of departments) {
          const facts = {
            personId: 'synthetic',
            role,
            departmentId,
            positionId: [],
            groupId: [],
            customRoleId: [],
          };
          const input = { leaveType: 'annual' as const, durationMinutes: 480 };
          const currentMatch = matchWorkflowRoute(
            { name: 'current', routes: [current] },
            input,
            facts
          ).route;
          if (currentMatch)
            assert.equal(
              matchWorkflowRoute(
                { name: 'earlier', routes: [earlier] },
                input,
                facts
              ).route,
              earlier
            );
        }
    }
  assert.ok(proven > routes.length);
});
