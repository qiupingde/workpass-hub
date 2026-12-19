import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { ReassignmentCandidateManager } from '../src/blocks/hr/leave-workspace/reassignment-candidate-manager';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { hrDictionary } from '../src/server/hr/localized-text';

test('reassignment reason is distinct from the leave application reason in each locale', () => {
  for (const locale of supportedLocales) {
    const dictionary = hrDictionary(locale);
    const reason = dictionary['hr.leaveManagement.reassignReason'];
    assert.ok(reason?.trim(), locale);
    assert.notEqual(reason, dictionary['hr.leave.reason'], locale);
  }
});

test('manager candidate is hidden when unavailable and excludes applicant and occupied approvers', () => {
  const previous = getLocale;
  try {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const discovery = [
      'leave-reassign-discovery',
      'manager',
      'session',
      'company',
    ];
    const queue = [
      'leave-reassign-queue',
      'manager',
      'session',
      'company',
      undefined,
    ];
    const props = {
      companyId: 'company',
      userId: 'manager',
      sessionId: 'session',
      approvers: [
        { userId: 'applicant', name: 'Applicant option', role: 'employee' },
        { userId: 'occupied', name: 'Already assigned', role: 'hr' },
        { userId: 'replacement', name: 'Available replacement', role: 'hr' },
      ],
    };
    const render = () =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client },
          createElement(ReassignmentCandidateManager, props)
        )
      );
    client.setQueryData(discovery, { available: false });
    assert.equal(render(), '');
    client.setQueryData(discovery, { available: true });
    client.setQueryData(queue, {
      items: [
        {
          id: 'request',
          version: 2,
          personName: 'Synthetic employee',
          applicantUserId: 'applicant',
          startOn: '2030-01-07',
          endOn: '2030-01-07',
          currentStep: 1,
          stepCount: 2,
          occupiedUserIds: ['occupied'],
          unavailable: [{ id: 'task', name: 'Prior reviewer' }],
        },
      ],
      nextCursor: null,
    });
    overwriteGetLocale(() => 'en');
    const en = render();
    assert.match(en, /Reassign leave approval/);
    assert.match(en, /Reason for reassignment/);
    assert.match(en, /Available replacement/);
    assert.doesNotMatch(en, /Applicant option|Already assigned/);
    overwriteGetLocale(() => 'zh');
    const zh = render();
    assert.match(zh, /改派请假审批/);
    assert.match(zh, /改派原因（必填）/);
  } finally {
    overwriteGetLocale(previous);
  }
});
