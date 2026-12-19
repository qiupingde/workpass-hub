import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EmployeeAccessIdentityBoundary } from '../src/blocks/hr/workspace/employee-access';
import { PersonCombobox } from '../src/components/hr/person-combobox';
import { Button } from '../src/components/ui/button';
import { m } from '../src/paraglide/messages.js';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

const summary = (code: string) => ({
  format: 'employee-access-v2',
  issueRecoveryVersion: 1,
  settings: { companyId: 'c1', publicCode: code, enabled: true, version: 1 },
});
const detail = {
  format: 'employee-access-person-v2',
  companyId: 'c1',
  personId: 'p1',
  account: null,
  member: null,
  unbound: { available: true, enabled: true, version: 0 },
};
const person = {
  id: 'p1',
  fullName: 'Synthetic confidential',
  personnelCode: 'EMP-001',
  version: 1,
};
const ok = (data: unknown) => Response.json({ code: 0, data });
const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
}

test('settings and both payslip switches submit the displayed session', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
  });
  overwriteGetLocale(() => 'en');
  const writes: any[] = [];
  let bound = false;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      writes.push(JSON.parse(String(init.body)));
      return ok({});
    }
    const search = new URL(String(url), 'http://localhost').searchParams;
    if (search.get('view') === 'summary') return ok(summary('SYNTHETIC'));
    if (search.has('peopleSearch'))
      return ok({ items: [person], hasMore: false, page: 1 });
    if (search.get('view') === 'person')
      return ok(
        bound
          ? {
              ...detail,
              unbound: null,
              member: {
                personId: 'p1',
                membershipId: 'm1',
                membershipVersion: 1,
                membershipActive: true,
                selfPayslipEnabled: true,
              },
            }
          : detail
      );
    throw Error('Unexpected request');
  };
  try {
    for (const isBound of [false, true]) {
      bound = isBound;
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      let renderer: ReactTestRenderer | undefined;
      try {
        await act(async () => {
          renderer = create(
            <QueryClientProvider client={client}>
              <EmployeeAccessIdentityBoundary
                companyId="c1"
                admin
                userId="user-a"
                sessionId="session-a"
              />
            </QueryClientProvider>
          );
        });
        for (
          let i = 0;
          i < 30 && !renderer!.root.findAllByType('form').length;
          i++
        )
          await tick();
        if (!isBound) {
          await act(async () =>
            renderer!.root
              .findByType('form')
              .props.onSubmit({ preventDefault() {} })
          );
          for (
            let i = 0;
            i < 30 && !writes.some((x) => x.action === 'configure');
            i++
          )
            await tick();
        }
        for (
          let i = 0;
          i < 30 &&
          !renderer!.root.findByType(PersonCombobox).props.options.length;
          i++
        )
          await tick();
        await act(async () =>
          renderer!.root.findByType(PersonCombobox).props.onChange('p1')
        );
        let toggle;
        for (let i = 0; i < 30; i++) {
          await tick();
          toggle = renderer!.root
            .findAllByType(Button)
            .find(
              (x) =>
                x.props.children ===
                m['hr.employee_access.payslip_access_disable']()
            );
          if (toggle) break;
        }
        assert.ok(toggle);
        await act(async () => toggle!.props.onClick());
        const action = isBound ? 'payslipAccess' : 'unboundPayslipAccess';
        for (let i = 0; i < 30 && !writes.some((x) => x.action === action); i++)
          await tick();
        assert.ok(writes.some((x) => x.action === action));
      } finally {
        await act(async () => renderer?.unmount());
        client.clear();
      }
    }
    assert.deepEqual(
      writes.map((x) => x.action),
      ['configure', 'unboundPayslipAccess', 'payslipAccess']
    );
    for (const write of writes) {
      assert.equal(write.companyId, 'c1');
      assert.equal(write.expectedSessionId, 'session-a');
    }
  } finally {
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('identity switch hides selected employee and discards a late credential response', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = globalThis.window;
  const mockWindow = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
  });
  (globalThis as any).window = mockWindow;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let phase = 1,
    resolveIssue: ((v: Response) => void) | undefined,
    resolveSecond: ((v: Response) => void) | undefined;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST')
      return new Promise<Response>((r) => {
        resolveIssue = r;
      });
    const search = new URL(String(url), 'http://localhost').searchParams;
    if (search.get('view') === 'summary')
      return phase === 1
        ? ok(summary('FIRST-CODE'))
        : new Promise<Response>((r) => {
            resolveSecond = r;
          });
    if (search.has('peopleSearch'))
      return ok({
        items: phase === 1 ? [person] : [],
        hasMore: false,
        page: 1,
      });
    if (search.get('view') === 'person') return ok(detail);
    throw Error('Unexpected request');
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const ui = (userId: string, sessionId: string) => (
    <QueryClientProvider client={client}>
      <EmployeeAccessIdentityBoundary
        companyId="c1"
        admin
        userId={userId}
        sessionId={sessionId}
      />
    </QueryClientProvider>
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(ui('user-a', 'session-a'));
    });
    for (
      let i = 0;
      i < 30 && !JSON.stringify(renderer!.toJSON()).includes('FIRST-CODE');
      i++
    )
      await tick();
    assert.match(JSON.stringify(renderer!.toJSON()), /FIRST-CODE/);
    await act(async () => {
      renderer!.root.findByType(PersonCombobox).props.onChange('p1');
    });
    for (let i = 0; i < 30; i++) {
      await tick();
      const b = renderer!.root
        .findAllByType(Button)
        .find(
          (x) =>
            x.props.children ===
            m['hr.employee_access.generate_issue_employee_access']()
        );
      if (b && !b.props.disabled) break;
    }
    const issue = renderer!.root
      .findAllByType(Button)
      .find(
        (x) =>
          x.props.children ===
          m['hr.employee_access.generate_issue_employee_access']()
      );
    assert.ok(issue && !issue.props.disabled);
    await act(async () => {
      issue.props.onClick();
    });
    assert.ok(resolveIssue);
    phase = 2;
    await act(async () => {
      renderer!.update(ui('user-b', 'session-b'));
    });
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /FIRST-CODE|Synthetic confidential|EMP-001/
    );
    await act(async () => {
      resolveIssue!(
        ok({
          personId: 'p1',
          employeeNumber: 'EMP-001',
          initialPassword: 'SYNTHETIC-ONE-TIME',
          requiresPasswordChange: true,
          managedAccount: true,
          alreadyIssued: false,
        })
      );
    });
    await tick();
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /SYNTHETIC-ONE-TIME|EMP-001|FIRST-CODE/
    );
    assert.ok(resolveSecond);
    await act(async () => {
      resolveSecond!(ok(summary('SECOND-CODE')));
    });
    for (
      let i = 0;
      i < 30 && !JSON.stringify(renderer!.toJSON()).includes('SECOND-CODE');
      i++
    )
      await tick();
    assert.match(JSON.stringify(renderer!.toJSON()), /SECOND-CODE/);
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /SYNTHETIC-ONE-TIME|FIRST-CODE/
    );
    await act(async () => {
      renderer!.update(ui('', ''));
    });
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /SECOND-CODE|EMP-001/
    );
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('visible credentials disappear on session switch and on validated authorization loss', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = globalThis.window;
  const mockWindow = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
  });
  (globalThis as any).window = mockWindow;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let deny = false;
  globalThis.fetch = async (url, init) => {
    if (
      init?.method === 'POST' &&
      JSON.parse(String(init.body)).action === 'issueReceipt'
    )
      return ok({
        status: 'issued',
        result: {
          personId: 'p1',
          employeeNumber: 'EMP-001',
          createdNewAccount: true,
          requiresPasswordChange: true,
          alreadyIssued: false,
        },
      });
    if (init?.method === 'POST')
      return ok({
        personId: 'p1',
        employeeNumber: 'EMP-001',
        initialPassword: 'SYNTHETIC-ONE-TIME',
        requiresPasswordChange: true,
        managedAccount: true,
        alreadyIssued: false,
      });
    const search = new URL(String(url), 'http://localhost').searchParams;
    if (deny && search.has('peopleSearch'))
      return Response.json(
        { code: -1, message: 'Permission denied' },
        { status: 403 }
      );
    if (search.get('view') === 'summary') return ok(summary('FIRST-CODE'));
    if (search.has('peopleSearch'))
      return ok({ items: [person], hasMore: false, page: 1 });
    if (search.get('view') === 'person') return ok(detail);
    throw Error('Unexpected request');
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const ui = (sid: string) => (
    <QueryClientProvider client={client}>
      <EmployeeAccessIdentityBoundary
        companyId="c1"
        admin
        userId="user-a"
        sessionId={sid}
      />
    </QueryClientProvider>
  );
  let renderer: ReactTestRenderer | undefined;
  const showCredential = async () => {
    for (
      let i = 0;
      i < 30 && !JSON.stringify(renderer!.toJSON()).includes('FIRST-CODE');
      i++
    )
      await tick();
    await act(async () => {
      renderer!.root.findByType(PersonCombobox).props.onChange('p1');
    });
    for (let i = 0; i < 30; i++) {
      await tick();
      const b = renderer!.root
        .findAllByType(Button)
        .find(
          (x) =>
            x.props.children ===
            m['hr.employee_access.generate_issue_employee_access']()
        );
      if (b && !b.props.disabled) break;
    }
    const issue = renderer!.root
      .findAllByType(Button)
      .find(
        (x) =>
          x.props.children ===
          m['hr.employee_access.generate_issue_employee_access']()
      );
    assert.ok(issue && !issue.props.disabled);
    await act(async () => {
      issue.props.onClick();
    });
    for (
      let i = 0;
      i < 30 &&
      !JSON.stringify(renderer!.toJSON()).includes('SYNTHETIC-ONE-TIME');
      i++
    )
      await tick();
    assert.match(JSON.stringify(renderer!.toJSON()), /SYNTHETIC-ONE-TIME/);
  };
  try {
    await act(async () => {
      renderer = create(ui('session-a'));
    });
    await showCredential();
    await act(async () => {
      renderer!.update(ui('session-b'));
    });
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /SYNTHETIC-ONE-TIME|EMP-001/
    );
    for (
      let i = 0;
      i < 40 && !JSON.stringify(renderer!.toJSON()).includes('Check status');
      i++
    )
      await tick();
    const check = renderer!.root
      .findAllByType('button')
      .find((b) => b.props.children === 'Check status');
    assert.ok(check);
    await act(async () => {
      check.props.onClick();
    });
    for (
      let i = 0;
      i < 30 && !JSON.stringify(renderer!.toJSON()).includes('Acknowledge');
      i++
    )
      await tick();
    const acknowledge = renderer!.root
      .findAllByType('button')
      .find((b) => b.props.children === 'Acknowledge');
    assert.ok(acknowledge);
    await act(async () => {
      acknowledge.props.onClick();
    });
    await showCredential();
    deny = true;
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ['hr-employee-access-people', 'c1', 'user-a', 'session-b'],
      });
    });
    for (
      let i = 0;
      i < 30 &&
      JSON.stringify(renderer!.toJSON()).includes('SYNTHETIC-ONE-TIME');
      i++
    )
      await tick();
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /SYNTHETIC-ONE-TIME|EMP-001|Synthetic confidential/
    );
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /access status is unavailable|account status is unavailable|unavailable/i
    );
    await tick();
    const cached = client
      .getQueryCache()
      .getAll()
      .map((q) => q.state.data);
    assert.doesNotMatch(
      JSON.stringify(cached),
      /Synthetic confidential|EMP-001|FIRST-CODE/
    );
    const mutations = client
      .getMutationCache()
      .getAll()
      .map((m) => m.state.data);
    assert.doesNotMatch(JSON.stringify(mutations), /SYNTHETIC-ONE-TIME/);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});
