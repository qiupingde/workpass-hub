import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EmployeeAccessIdentityBoundary } from '../src/blocks/hr/workspace/employee-access';
import { PersonCombobox } from '../src/components/hr/person-combobox';
import { Button } from '../src/components/ui/button';
import { m } from '../src/paraglide/messages.js';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v));
  }
}
const ok = (data: unknown) => Response.json({ code: 0, data });
const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });

test('lost issue response survives a remount, reveals no password and requires acknowledgement', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    store = new MemoryStorage();
  (globalThis as any).window = Object.assign(new EventTarget(), {
    localStorage: store,
  });
  overwriteGetLocale(() => 'en');
  let committed = false,
    issuedKey = '',
    receiptChecks = 0;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.action === 'issue') {
        assert.match(body.data.idempotencyKey, /^[0-9a-f-]{36}$/);
        issuedKey = body.data.idempotencyKey;
        committed = true;
        throw Error('synthetic lost response');
      }
      if (body.action === 'issueReceipt') {
        assert.equal(body.data.requestKey, issuedKey);
        receiptChecks++;
        return ok({
          status: 'issued',
          result: {
            personId: 'p1',
            employeeNumber: 'E-101',
            createdNewAccount: true,
            requiresPasswordChange: true,
            alreadyIssued: false,
          },
        });
      }
      throw Error('Unexpected POST');
    }
    const p = new URL(String(url), 'http://localhost').searchParams;
    if (p.get('view') === 'summary')
      return ok({
        format: 'employee-access-v2',
        issueRecoveryVersion: 1,
        settings: {
          companyId: 'c1',
          publicCode: 'C1',
          enabled: true,
          version: 1,
        },
      });
    if (p.has('peopleSearch'))
      return ok({
        items: [
          {
            id: 'p1',
            fullName: 'Synthetic worker',
            personnelCode: committed ? 'E-101' : '',
            version: committed ? 2 : 1,
          },
        ],
        hasMore: false,
        page: 1,
      });
    if (p.get('view') === 'person')
      return ok({
        format: 'employee-access-person-v2',
        companyId: 'c1',
        personId: 'p1',
        account: committed
          ? {
              personId: 'p1',
              employeeNumber: 'E-101',
              requiresPasswordChange: true,
              managedAccount: true,
              membershipId: null,
              membershipVersion: null,
              membershipActive: null,
              selfPayslipEnabled: null,
            }
          : null,
        member: null,
        unbound: committed
          ? null
          : { available: true, enabled: true, version: 0 },
      });
    throw Error('Unexpected GET');
  };
  const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    }),
    ui = () => (
      <QueryClientProvider client={client}>
        <EmployeeAccessIdentityBoundary
          companyId="c1"
          admin
          userId="u1"
          sessionId="s1"
        />
      </QueryClientProvider>
    );
  let renderer: ReactTestRenderer | undefined;
  const wait = async (text: string) => {
    for (
      let i = 0;
      i < 100 && !JSON.stringify(renderer!.toJSON()).includes(text);
      i++
    )
      await tick();
    assert.ok(JSON.stringify(renderer!.toJSON()).includes(text), text);
  };
  try {
    await act(async () => {
      renderer = create(ui());
    });
    await wait('C1');
    await act(async () => {
      renderer!.root.findByType(PersonCombobox).props.onChange('p1');
    });
    let issue;
    for (let i = 0; i < 100; i++) {
      await tick();
      issue = renderer!.root
        .findAllByType(Button)
        .find(
          (x) =>
            x.props.children ===
            m['hr.employee_access.generate_issue_employee_access']()
        );
      if (issue && !issue.props.disabled) break;
    }
    assert.ok(issue && !issue.props.disabled);
    await act(async () => issue!.props.onClick());
    await wait('Unconfirmed employee access');
    assert.equal(committed, true);
    assert.equal(store.length, 1);
    const saved = JSON.stringify([store.key(0), store.getItem(store.key(0)!)]);
    assert.doesNotMatch(saved, /p1|E-101|Synthetic|password/i);
    await act(async () => renderer!.unmount());
    await act(async () => {
      renderer = create(ui());
    });
    await wait('Unconfirmed employee access');
    let button = renderer!.root
      .findAllByType('button')
      .find((x) => x.props.children === 'Check status');
    assert.ok(button);
    await act(async () => button!.props.onClick());
    await wait('initial password cannot be recovered');
    assert.equal(receiptChecks, 1);
    assert.equal(store.length, 1);
    button = renderer!.root
      .findAllByType('button')
      .find((x) => x.props.children === 'Acknowledge');
    assert.ok(button);
    await act(async () => button!.props.onClick());
    for (let i = 0; i < 40 && store.length; i++) await tick();
    assert.equal(store.length, 0);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('an unresolved saved request can be safely cancelled and acknowledged after restart', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    store = new MemoryStorage();
  (globalThis as any).window = Object.assign(new EventTarget(), {
    localStorage: store,
  });
  overwriteGetLocale(() => 'en');
  const { employeeIssueRecoveryScope, rememberEmployeeIssueRecovery } =
    await import('../src/blocks/hr/workspace/employee-issue-recovery-storage');
  const scope = await employeeIssueRecoveryScope('c1', 'u1'),
    key = crypto.randomUUID();
  rememberEmployeeIssueRecovery(store, scope, key);
  let canceled = false;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      assert.equal(body.data.requestKey, key);
      assert.equal(body.expectedSessionId, 's1');
      if (body.action === 'issueReceipt') return ok({ status: 'unresolved' });
      if (body.action === 'cancelIssue') {
        canceled = true;
        return ok({ status: 'cancelled' });
      }
      throw Error('Unexpected POST');
    }
    const p = new URL(String(url), 'http://localhost').searchParams;
    if (p.get('view') === 'summary')
      return ok({
        format: 'employee-access-v2',
        issueRecoveryVersion: 1,
        settings: {
          companyId: 'c1',
          publicCode: 'C1',
          enabled: true,
          version: 1,
        },
      });
    if (p.has('peopleSearch'))
      return ok({ items: [], hasMore: false, page: 1 });
    throw Error('Unexpected GET');
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (text: string) => {
    for (
      let i = 0;
      i < 100 && !JSON.stringify(renderer!.toJSON()).includes(text);
      i++
    )
      await tick();
    assert.ok(JSON.stringify(renderer!.toJSON()).includes(text), text);
  };
  const click = async (text: string) => {
    const b = renderer!.root
      .findAllByType('button')
      .find((x) => x.props.children === text);
    assert.ok(b && !b.props.disabled);
    await act(async () => b.props.onClick());
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <EmployeeAccessIdentityBoundary
            companyId="c1"
            admin
            userId="u1"
            sessionId="s1"
          />
        </QueryClientProvider>
      );
    });
    await wait('Unconfirmed employee access');
    await click('Check status');
    await wait('No receipt yet');
    assert.equal(store.length, 1);
    await click('Cancel unconfirmed request');
    await wait('Request cancelled');
    assert.equal(canceled, true);
    assert.equal(store.length, 1);
    await click('Acknowledge');
    for (let i = 0; i < 30 && store.length; i++) await tick();
    assert.equal(store.length, 0);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('old server and unavailable recovery storage cannot silently issue an employee number', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  for (const mode of ['old-server', 'storage-failure'] as const) {
    class FailingStorage extends MemoryStorage {
      override setItem(k: string, v: string) {
        if (mode === 'storage-failure') throw Error('storage denied');
        super.setItem(k, v);
      }
    }
    (globalThis as any).window = Object.assign(new EventTarget(), {
      localStorage: new FailingStorage(),
    });
    let posts = 0;
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') {
        posts++;
        throw Error('Unexpected POST');
      }
      const p = new URL(String(url), 'http://localhost').searchParams;
      if (p.get('view') === 'summary')
        return ok({
          format: 'employee-access-v2',
          ...(mode === 'old-server' ? {} : { issueRecoveryVersion: 1 }),
          settings: {
            companyId: 'c1',
            publicCode: 'C1',
            enabled: true,
            version: 1,
          },
        });
      if (p.has('peopleSearch'))
        return ok({
          items: [
            {
              id: 'p1',
              fullName: 'Synthetic worker',
              personnelCode: '',
              version: 1,
            },
          ],
          hasMore: false,
          page: 1,
        });
      if (p.get('view') === 'person')
        return ok({
          format: 'employee-access-person-v2',
          companyId: 'c1',
          personId: 'p1',
          account: null,
          member: null,
          unbound: { available: true, enabled: true, version: 0 },
        });
      throw Error('Unexpected GET');
    };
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
              userId="u1"
              sessionId="s1"
            />
          </QueryClientProvider>
        );
      });
      for (
        let i = 0;
        i < 80 && !JSON.stringify(renderer!.toJSON()).includes('C1');
        i++
      )
        await tick();
      await act(async () =>
        renderer!.root.findByType(PersonCombobox).props.onChange('p1')
      );
      let issue;
      for (let i = 0; i < 50; i++) {
        await tick();
        issue = renderer!.root
          .findAllByType(Button)
          .find(
            (x) =>
              x.props.children ===
              m['hr.employee_access.generate_issue_employee_access']()
          );
        if (issue && (mode === 'old-server' || !issue.props.disabled)) break;
      }
      assert.ok(issue);
      if (mode === 'old-server') assert.equal(issue.props.disabled, true);
      else {
        assert.equal(issue.props.disabled, false);
        await act(async () => issue.props.onClick());
        assert.equal(posts, 0);
        assert.match(JSON.stringify(renderer!.toJSON()), /unavailable/i);
      }
    } finally {
      await act(async () => renderer?.unmount());
      client.clear();
    }
  }
  globalThis.fetch = oldFetch;
  (globalThis as any).window = oldWindow;
  overwriteGetLocale(oldLocale);
});
