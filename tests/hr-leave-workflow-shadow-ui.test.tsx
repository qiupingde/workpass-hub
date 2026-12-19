import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { WorkflowDraft } from '../src/blocks/hr/leave-workspace/workflow-draft';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { hrDictionary } from '../src/server/hr/localized-text';

test('workflow editor shows the earlier branch that prevents a later match', () => {
  const old = getLocale;
  overwriteGetLocale(() => 'en');
  const client = new QueryClient();
  try {
    const step = {
      name: 'Review',
      mode: 'any' as const,
      approvers: { kind: 'hr' as const },
    };
    const definition = {
      name: 'Synthetic workflow',
      routes: [
        {
          name: 'All annual',
          leaveTypes: ['annual' as const],
          applicant: {
            mode: 'all' as const,
            rules: [
              { field: 'role' as const, values: ['employee', 'manager'] },
            ],
          },
          steps: [step],
        },
        {
          name: 'Short annual',
          leaveTypes: ['annual' as const],
          maxMinutes: 480,
          applicant: {
            mode: 'all' as const,
            rules: [{ field: 'role' as const, values: ['employee'] }],
          },
          steps: [step],
        },
        { name: 'Fallback', leaveTypes: [], steps: [step] },
      ],
    };
    const configuration = {
      people: [],
      approvers: [],
      limits: { maxSteps: 5, maxApproversPerStep: 20 },
      workflowOptions: {
        roles: [],
        departments: [],
        positions: [],
        groups: [],
        customRoles: [],
      },
    };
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
      overwriteGetLocale(() => locale);
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <WorkflowDraft
            companyId="synthetic"
            initialDefinition={definition}
            configuration={configuration as any}
            busy={false}
            save={async () => ({ id: 'synthetic' })}
            close={() => {}}
          />
        </QueryClientProvider>
      );
      const expected = hrDictionary(locale)
        ['hr.leaveManagement.workflow.shadowedRoute']!.replace('{current}', '2')
        .replace('{earlier}', '1');
      assert.ok(html.includes(expected), locale);
      assert.ok(
        !html.includes('{current}') && !html.includes('{earlier}'),
        locale
      );
    }
  } finally {
    client.clear();
    overwriteGetLocale(old);
  }
});

test('workflow editor identifies combined earlier branches in every supported language', () => {
  const old = getLocale;
  const client = new QueryClient();
  const step = {
    name: 'Review',
    mode: 'any' as const,
    approvers: { kind: 'hr' as const },
  };
  const definition = {
    name: 'Synthetic',
    routes: [
      { name: 'Annual', leaveTypes: ['annual' as const], steps: [step] },
      { name: 'Sick', leaveTypes: ['sick' as const], steps: [step] },
      {
        name: 'Both',
        leaveTypes: ['annual' as const, 'sick' as const],
        steps: [step],
      },
      { name: 'Fallback', leaveTypes: [], steps: [step] },
    ],
  };
  const configuration = {
    people: [],
    approvers: [],
    limits: { maxSteps: 5, maxApproversPerStep: 20 },
    workflowOptions: {
      roles: [],
      departments: [],
      positions: [],
      groups: [],
      customRoles: [],
    },
  };
  try {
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
      overwriteGetLocale(() => locale);
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <WorkflowDraft
            companyId="synthetic"
            initialDefinition={definition}
            configuration={configuration as any}
            busy={false}
            save={async () => ({ id: 'synthetic' })}
            close={() => {}}
          />
        </QueryClientProvider>
      );
      const expected = hrDictionary(locale)
        [
          'hr.leaveManagement.workflow.jointlyShadowedRoute'
        ]!.replace('{current}', '3')
        .replace('{earlier}', '1, 2');
      assert.ok(html.includes(expected), locale);
    }
  } finally {
    client.clear();
    overwriteGetLocale(old);
  }
});
