import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  leaveApproverLabels,
  leavePersonLabels,
} from '../src/blocks/hr/leave-workspace/person-label';
import {
  PolicyEligibilityEditor,
  unrestrictedEligibility,
} from '../src/blocks/hr/leave-workspace/policy-eligibility-editor';
import {
  workflowOptions,
  workflowValues,
} from '../src/blocks/hr/leave-workspace/workflow-conditions';
import { WorkflowPreview } from '../src/blocks/hr/leave-workspace/workflow-preview';
import { OrganizationEditor } from '../src/blocks/hr/tenant-templates/organization-editor';
import { localeNames, supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('organization form renders translation inputs only with server capability and localizes names', () => {
  const original = getLocale;
  try {
    overwriteGetLocale(() => 'zh');
    const unit = {
      id: 'department',
      kind: 'department' as const,
      name: 'Operations',
      nameTranslations: { zh: '运营部' },
      version: 1,
      active: true,
    };
    const base = {
      catalog: [],
      organizationUnits: [unit],
      people: [],
      profiles: [],
    };
    const render = (enabled: boolean) =>
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <OrganizationEditor
            userId="test"
            companyId="company"
            data={{ ...base, organizationNameTranslations: enabled }}
          />
        </QueryClientProvider>
      );
    const current = render(true),
      legacy = render(false);
    assert.match(current, /运营部/);
    for (const locale of supportedLocales)
      assert.ok(current.includes(localeNames[locale]), locale);
    assert.ok(!legacy.includes(localeNames.bn));
    assert.match(legacy, /运营部/);
    for (const locale of supportedLocales) {
      const messages = JSON.parse(
        readFileSync(`messages/${locale}.json`, 'utf8')
      );
      assert.ok(messages['hr.tenant_templates.unit_name_translations']);
    }
  } finally {
    overwriteGetLocale(original);
  }
});

test('leave configuration labels use organization translations with original fallback', () => {
  const original = getLocale;
  try {
    const configuration: any = {
      people: [],
      workflowOptions: {
        roles: [],
        customRoles: [],
        departments: [
          { id: 'd', name: 'Operations', nameTranslations: { zh: '运营部' } },
        ],
        positions: [
          { id: 'p', name: 'Operator', nameTranslations: { zh: '操作员' } },
        ],
        groups: [],
      },
    };
    overwriteGetLocale(() => 'zh');
    assert.equal(
      workflowOptions(configuration, 'departmentId')[0].name,
      '运营部'
    );
    assert.equal(workflowValues(configuration, 'positionId', ['p']), '操作员');
    overwriteGetLocale(() => 'bn');
    assert.equal(
      workflowOptions(configuration, 'departmentId')[0].name,
      'Operations'
    );
    assert.equal(
      workflowValues(configuration, 'positionId', ['p']),
      'Operator'
    );
  } finally {
    overwriteGetLocale(original);
  }
});

test('leave configuration distinguishes same-named people by personnel number', () => {
  const configuration: any = {
    people: [
      { id: 'one', name: 'Synthetic Lee', personnelCode: 'E001' },
      { id: 'two', name: 'Synthetic Lee', personnelCode: 'E002' },
      { id: 'three', name: 'No code' },
      { id: 'abcdefgh1', name: 'Same without code' },
      { id: 'abcdefgh2', name: 'Same without code', personnelCode: ' ' },
    ],
    approvers: [],
    workflowOptions: {
      roles: [],
      customRoles: [],
      departments: [],
      positions: [],
      groups: [],
    },
  };
  assert.deepEqual(
    workflowOptions(configuration, 'personId').map((person) => person.name),
    [
      'Synthetic Lee · E001',
      'Synthetic Lee · E002',
      'No code',
      'Same without code · abcdefgh1',
      'Same without code · abcdefgh2',
    ]
  );
  assert.equal(
    workflowValues(configuration, 'personId', ['two']),
    'Synthetic Lee · E002'
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowPreview
        companyId="company"
        definition={{ name: 'Test', routes: [] }}
        configuration={configuration}
      />
      <PolicyEligibilityEditor
        configuration={configuration}
        enabled={true}
        setEnabled={() => {}}
        value={unrestrictedEligibility()}
        onChange={() => {}}
      />
    </QueryClientProvider>
  );
  assert.ok(html.includes('Synthetic Lee · E001'));
  assert.ok(html.includes('Synthetic Lee · E002'));
  assert.ok(html.includes('No code'));
  assert.equal((html.match(/Same without code · abcdefgh1/g) ?? []).length, 2);
  assert.equal((html.match(/Same without code · abcdefgh2/g) ?? []).length, 2);
  assert.equal(
    workflowValues(configuration, 'personId', ['abcdefgh2']),
    'Same without code · abcdefgh2'
  );
});

test('same-named reviewers have distinct labels even without personnel numbers', () => {
  const labels = leaveApproverLabels(
    [
      {
        userId: 'u1',
        name: 'Synthetic reviewer',
        role: 'hr',
        personnelCode: 'HR001',
      },
      {
        userId: 'u2',
        name: 'Synthetic reviewer',
        role: 'hr',
        personnelCode: 'HR002',
      },
      { userId: 'u3', name: 'Other reviewer', role: 'hr' },
      { userId: 'u4', name: 'Other reviewer', role: 'hr', personnelCode: null },
    ],
    () => 'HR'
  );
  assert.equal(labels.get('u1'), 'Synthetic reviewer · HR · HR001');
  assert.equal(labels.get('u2'), 'Synthetic reviewer · HR · HR002');
  assert.equal(labels.get('u3'), 'Other reviewer · HR · u3');
  assert.equal(labels.get('u4'), 'Other reviewer · HR · u4');
  assert.equal(new Set(labels.values()).size, 4);
  const collision = leaveApproverLabels(
    [
      { userId: 'abcdefgh1', name: 'Same', role: 'hr' },
      { userId: 'abcdefgh2', name: 'Same', role: 'hr' },
    ],
    () => 'HR'
  );
  assert.equal(collision.get('abcdefgh1'), 'Same · HR · abcdefgh1');
  assert.equal(collision.get('abcdefgh2'), 'Same · HR · abcdefgh2');
});

test('duplicate name and personnel code still show different employee IDs', () => {
  const labels = leavePersonLabels([
    { id: 'abcdefgh1', name: 'Same', personnelCode: 'E001' },
    { id: 'abcdefgh2', name: 'Same', personnelCode: 'E001' },
  ]);
  assert.equal(labels.get('abcdefgh1'), 'Same · E001 · abcdefgh1');
  assert.equal(labels.get('abcdefgh2'), 'Same · E001 · abcdefgh2');
});

test('generated ID suffixes do not collide with another visible name', () => {
  const people = [
    { id: 'abcdefgh1', name: 'Same' },
    { id: 'abcdefgh2', name: 'Same' },
    { id: 'third', name: 'Same · abcdefgh1' },
    { id: 'fourth', name: 'Same · abcdefgh1 · abcdefgh1' },
  ];
  const labels = leavePersonLabels(people);
  assert.equal(new Set(labels.values()).size, 4);
  assert.equal(labels.get('abcdefgh2'), 'Same · abcdefgh2');
  assert.deepEqual(
    [...labels.entries()].sort(),
    [...leavePersonLabels(people.reverse()).entries()].sort()
  );
  const reviewers = leaveApproverLabels(
    [
      { userId: 'abcdefgh1', name: 'Same', role: 'hr' },
      { userId: 'abcdefgh2', name: 'Same', role: 'hr' },
      { userId: 'third', name: 'Same · HR · abcdefgh1', role: '' },
    ],
    (role) => (role === 'hr' ? 'HR' : '')
  );
  assert.equal(new Set(reviewers.values()).size, 3);
});
