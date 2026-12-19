import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  SalaryAllocationEditor,
  salaryAmountCents,
} from '../src/blocks/hr/payroll-settlement/project-salary-allocation';
import { ProjectSnapshotLabels } from '../src/blocks/hr/workspace/project-snapshot-labels';
import { tDynamic } from '../src/core/i18n/dynamic';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { ProjectCatalogTestRouter } from './project-catalog-test-router';

test('every saved project label remains visible in the selected language with fallback', () => {
  const labels: {
    code: string;
    name: string;
    nameTranslations: Record<string, string>;
  }[] = [
    { code: 'A', name: 'Earlier', nameTranslations: { zh: '旧名称' } },
    { code: 'B', name: 'Later <site>', nameTranslations: {} },
  ];
  const zh = renderToStaticMarkup(
    <ProjectSnapshotLabels labels={labels} locale="zh" />
  );
  assert.match(zh, /旧名称/);
  assert.match(zh, /Later &lt;site&gt;/);
  assert.match(zh, /A/);
  assert.match(zh, /B/);
  const en = renderToStaticMarkup(
    <ProjectSnapshotLabels labels={labels} locale="en" />
  );
  assert.match(en, /Earlier/);
  assert.match(en, /Later &lt;site&gt;/);
});

const project = (id: string) => ({
  id,
  version: 1,
  code: id.toUpperCase(),
  name: 'Project ' + id,
  nameTranslations: {},
});
const value = {
  source: {
    payrollId: 'pay',
    calculationId: 'calc',
    lineId: 'line',
    personId: 'person',
    period: '2030-03',
    currency: 'SGD',
    amountCents: 300000,
  },
  payrollVersion: 3,
  revision: 0,
  allocations: [],
  unallocatedCents: 300000,
};

test('salary amounts use exact cents and reject invalid or excessive inputs', () => {
  assert.equal(salaryAmountCents('1200.05'), 120005);
  assert.equal(salaryAmountCents('1000000.00'), 100000000);
  for (const input of [
    '0',
    '-1',
    '1.001',
    '1,000',
    '1e3',
    '1000000.01',
    '',
    '01',
  ])
    assert.equal(salaryAmountCents(input), null, input);
});

test('salary allocation refuses to send when a recovery marker cannot be stored', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => true,
  });
  overwriteGetLocale(() => 'en');
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw Error('unexpected request');
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <SalaryAllocationEditor
            value={value}
            projects={[]}
            companyId="company"
            sessionId="session"
            close={() => {}}
            saved={async () => true}
            accessDenied={() => {}}
            recovery={{
              ready: true,
              error: false,
              tokens: [],
              versionFor: () => 2,
              remember: () => {
                throw Error('storage denied');
              },
              forget: () => {},
            }}
          />
        </ProjectCatalogTestRouter>
      );
    });
    await act(async () =>
      renderer!.root.findByType('form').props.onSubmit({ preventDefault() {} })
    );
    assert.equal(requests, 0);
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /Recovery information is unavailable/
    );
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('salary allocation handles lost response by retrying the same request without duplicating a write', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => true,
  });
  overwriteGetLocale(() => 'en');
  const requests: any[] = [];
  const markers = new Set<string>();
  let saved = 0,
    closed = 0,
    denied = false;
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    if (requests.length === 1)
      return Response.json(
        { code: -1, message: 'Synthetic network error' },
        { status: 502 }
      );
    return Response.json({ code: 0, data: { id: 'allocation', revision: 1 } });
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <SalaryAllocationEditor
            value={value}
            projects={[project('a'), project('b')]}
            companyId="company"
            sessionId="session"
            recovery={{
              ready: true,
              error: false,
              tokens: [],
              versionFor: () => 2,
              remember: (key) => {
                markers.add(key);
              },
              forget: (key) => {
                markers.delete(key);
              },
            }}
            close={() => {
              closed++;
            }}
            saved={async () => {
              saved++;
              return true;
            }}
            accessDenied={() => {
              denied = true;
            }}
          />
        </ProjectCatalogTestRouter>
      );
    });
    const button = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .find((v) => v.children.includes(label))!;
    await act(async () => button('Add project').props.onClick());
    await act(async () => {
      renderer!.root
        .findByType('select')
        .props.onChange({ target: { value: 'a' } });
      renderer!.root.findByType('input').props.onChange({
        target: { value: '1200.05' },
        currentTarget: { value: '1200.05' },
        nativeEvent: {},
      });
    });
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(requests.length, 1);
    assert.equal(markers.has(requests[0].data.idempotencyKey), true);
    assert.equal(requests[0].data.allocations[0].amountCents, 120005);
    assert.equal(button('Retry same request').props.disabled, false);
    assert.equal(button('Close').props.disabled, true);
    await act(async () => {
      button('Retry same request').props.onClick();
    });
    assert.equal(requests.length, 2);
    assert.equal(markers.size, 0);
    assert.deepEqual(requests[1], requests[0]);
    assert.equal(saved, 1);
    assert.equal(closed, 1);
    assert.equal(denied, false);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('salary draft blocks local navigation and rejects repeated submission while saving', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => false,
  });
  overwriteGetLocale(() => 'en');
  let count = 0,
    finish!: (value: Response) => void;
  globalThis.fetch = async () => {
    count++;
    return new Promise<Response>((resolve) => {
      finish = resolve;
    });
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <SalaryAllocationEditor
            value={value}
            projects={[project('a')]}
            companyId="company"
            sessionId="session"
            recovery={{
              ready: true,
              error: false,
              tokens: [],
              versionFor: () => 2,
              remember: () => {},
              forget: () => {},
            }}
            close={() => {}}
            saved={async () => true}
            accessDenied={() => {}}
          />
        </ProjectCatalogTestRouter>
      );
    });
    const button = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .find((v) => v.children.includes(label))!;
    await act(async () => button('Add project').props.onClick());
    await act(async () => {
      renderer!.root
        .findByType('select')
        .props.onChange({ target: { value: 'a' } });
      renderer!.root.findByType('input').props.onChange({
        target: { value: '500.00' },
        currentTarget: { value: '500.00' },
        nativeEvent: {},
      });
    });
    assert.equal(
      window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      ),
      false
    );
    await act(async () => {
      const form = renderer!.root.findByType('form');
      form.props.onSubmit({ preventDefault() {} });
      form.props.onSubmit({ preventDefault() {} });
    });
    assert.equal(count, 1);
    assert.equal(
      window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      ),
      false
    );
    await act(async () => {
      finish(
        Response.json({ code: 0, data: { id: 'allocation', revision: 1 } })
      );
    });
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('salary editor signals authorization loss instead of retrying a rejected write', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => true,
  });
  overwriteGetLocale(() => 'en');
  globalThis.fetch = async () =>
    Response.json({ code: -1, message: 'Sign in' }, { status: 401 });
  let denied: boolean | undefined, renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <SalaryAllocationEditor
            value={value}
            projects={[project('a')]}
            companyId="company"
            sessionId="session"
            recovery={{
              ready: true,
              error: false,
              tokens: [],
              versionFor: () => 2,
              remember: () => {},
              forget: () => {},
            }}
            close={() => {}}
            saved={async () => true}
            accessDenied={(uncertain) => {
              denied = uncertain;
            }}
          />
        </ProjectCatalogTestRouter>
      );
    });
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(denied, false);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('project salary interface has all supported language strings', () => {
  for (const language of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      readFileSync(`messages/${language}.json`, 'utf8')
    );
    for (const key of [
      'title',
      'description',
      'fixed',
      'unallocated',
      'assign',
      'project',
      'amount',
      'add',
      'remove',
      'save',
      'close',
      'empty',
      'noProjects',
      'invalid',
      'saved',
      'unknown',
      'retry',
      'unavailable',
      'archived',
      'discard',
      'busy',
      'abandon',
      'abandonConfirm',
      'pickerPeriod',
      'pickerSearch',
      'pickerFind',
      'pickerLoading',
      'pickerEmpty',
      'pickerNoNumber',
      'pickerSelect',
      'pickerNext',
      'pickerPrevious',
      'summaryTitle',
      'summaryScope',
      'summaryPeriod',
      'summaryLoad',
      'summaryStale',
      'summarySnapshot',
      'summaryFixed',
      'summaryAssigned',
      'summaryUnallocated',
      'summaryApproved',
      'summaryIncluded',
      'summaryOutside',
      'summaryNoFixed',
      'summaryNoProjects',
      'summaryLabelsChanged',
      'summaryPending',
    ])
      assert.ok(
        messages['hr.projectSalary.' + key]?.trim(),
        `${language}:${key}`
      );
  }
});

test('compiled project salary picker and summary labels match every locale file', () => {
  const original = getLocale;
  try {
    for (const language of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'my',
      'ta',
    ] as const) {
      overwriteGetLocale(() => language);
      const messages = JSON.parse(
        readFileSync(`messages/${language}.json`, 'utf8')
      );
      for (const key of [
        'pickerPeriod',
        'pickerSearch',
        'pickerFind',
        'pickerLoading',
        'pickerEmpty',
        'pickerNoNumber',
        'pickerSelect',
        'pickerNext',
        'pickerPrevious',
        'summaryTitle',
        'summaryScope',
        'summaryPeriod',
        'summaryLoad',
        'summaryStale',
        'summarySnapshot',
        'summaryFixed',
        'summaryAssigned',
        'summaryUnallocated',
        'summaryApproved',
        'summaryIncluded',
        'summaryOutside',
        'summaryNoFixed',
        'summaryNoProjects',
        'summaryLabelsChanged',
        'summaryPending',
      ]) {
        const name = 'hr.projectSalary.' + key;
        assert.equal(tDynamic(name), messages[name], `${language}:${key}`);
      }
    }
  } finally {
    overwriteGetLocale(original);
  }
});

test('compiled normal-time readiness labels match every supported locale', () => {
  const original = getLocale;
  try {
    for (const language of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'my',
      'ta',
    ] as const) {
      overwriteGetLocale(() => language);
      const messages = JSON.parse(
        readFileSync(`messages/${language}.json`, 'utf8')
      );
      for (const key of [
        'title',
        'scope',
        'wageTitle',
        'wageHierarchyScope',
        'wageGroup',
        'wageJob',
        'overtimeWageTitle',
        'overtimeWageScope',
        'overtimeWageLine',
        'overtimeWageEmpty',
        'wageScope',
        'wageTotal',
        'wageWindowExplanation',
        'wageWindowStandalone',
        'wageWindowAdjustment',
        'unavailable',
        'refresh',
        'loading',
        'stale',
        'snapshot',
        'empty',
        'line',
        'verified',
        'unverifiable',
        'normal',
        'assigned',
        'unassigned',
        'minutes',
        'state.complete',
        'state.partial',
        'state.unallocated',
        'state.zero_normal',
        'state.stale_time',
        'state.stale_allocation',
        'state.unsupported_rich_time',
      ]) {
        const name = 'hr.projectTimeReadiness.' + key;
        assert.ok(messages[name]?.trim(), `${language}:${key}`);
        assert.equal(tDynamic(name), messages[name], `${language}:${key}`);
      }
    }
  } finally {
    overwriteGetLocale(original);
  }
});

test('editor retains pending salary save until safe cancellation is confirmed', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => true,
  });
  overwriteGetLocale(() => 'en');
  const markers = new Set<string>();
  let calls = 0,
    original = '';
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls++;
    if (String(url).includes('project-salary-allocation')) {
      assert.equal(body.expectedSessionId, 'session');
      assert.equal(body.data.recoveryVersion, 2);
      original = body.data.idempotencyKey;
      return Response.json(
        { code: -1, message: 'Synthetic delay' },
        { status: 502 }
      );
    }
    assert.equal(body.requestKey, original);
    assert.equal(body.expectedSessionId, 'session');
    assert.equal(body.recoveryVersion, 2);
    assert.equal(body.action, 'cancel');
    if (calls === 2)
      return Response.json(
        { code: -1, message: 'Synthetic cancel failure' },
        { status: 502 }
      );
    return Response.json({ code: 0, data: { outcome: 'cancelled' } });
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <SalaryAllocationEditor
            value={value}
            projects={[project('a')]}
            companyId="company"
            sessionId="session"
            recovery={{
              ready: true,
              error: false,
              tokens: [],
              versionFor: () => 2,
              remember: (key, version) => {
                assert.equal(version, 2);
                markers.add(key);
              },
              forget: (key) => {
                markers.delete(key);
              },
            }}
            close={() => {}}
            saved={async () => true}
            accessDenied={() => assert.fail('denied')}
          />
        </ProjectCatalogTestRouter>
      );
    });
    const button = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .find((v) => v.children.includes(label))!;
    await act(async () => button('Add project').props.onClick());
    await act(async () => {
      renderer!.root
        .findByType('select')
        .props.onChange({ target: { value: 'a' } });
      renderer!.root.findByType('input').props.onChange({
        target: { value: '100' },
        currentTarget: { value: '100' },
        nativeEvent: {},
      });
    });
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(markers.size, 1);
    assert.equal(button('Close').props.disabled, true);
    await act(async () => {
      await button('Cancel unconfirmed save').props.onClick();
    });
    assert.equal(markers.size, 1);
    assert.match(JSON.stringify(renderer!.toJSON()), /Could not cancel safely/);
    await act(async () => {
      await button('Cancel unconfirmed save').props.onClick();
    });
    assert.equal(markers.size, 0);
    assert.match(JSON.stringify(renderer!.toJSON()), /The save was cancelled/);
    assert.equal(button('Save allocation').props.disabled, true);
    assert.equal(calls, 3);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});
