import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  EmployeeContactChange,
  parseEmployeeContactProfile,
} from '../src/blocks/hr/profile-change/employee';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
}
const savedWindow = (globalThis as any).window;
let memoryStorage: MemoryStorage;
beforeEach(() => {
  memoryStorage = new MemoryStorage();
  const target = new EventTarget() as any;
  target.localStorage = memoryStorage;
  target.confirm = () => true;
  (globalThis as any).window = target;
});
afterEach(() => {
  (globalThis as any).window = savedWindow;
});
async function waitForRecovery() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

test('every supported language includes the delayed-request warning at each exit and retry prompt', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    const warning = messages['hr.profileChange.employeeStopWarning'];
    assert.ok(warning);
    assert.ok(messages['hr.timeBatch.discardEdits'], `${locale}:discard`);
    for (const key of [
      'employeeSwitchLocked',
      'leaveHelp',
      'employeeUncertain',
    ])
      assert.ok(
        messages[`hr.profileChange.${key}`].includes(warning),
        `${locale}:${key}`
      );
  }
});

test('contact profile rejects old or mismatched employee identity', () => {
  const profile = {
    companyId: 'company',
    personId: 'person',
    personVersion: 1,
    phone: '',
    homeCountryAddress: '',
    singaporeAddress: '',
    emergencyContactName: '',
    emergencyContactRelationship: '',
    emergencyContactPhone: '',
  };
  assert.equal(
    parseEmployeeContactProfile(profile, 'company', 'person').personId,
    'person'
  );
  assert.throws(() =>
    parseEmployeeContactProfile(profile, 'company', 'replacement')
  );
  assert.throws(() =>
    parseEmployeeContactProfile(profile, 'other-company', 'person')
  );
  const { personId: _personId, ...oldServer } = profile;
  assert.throws(() =>
    parseEmployeeContactProfile(oldServer, 'company', 'person')
  );
});

test('employee sends changed fields and retries an uncertain submission with the same key', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const profile = {
    companyId: 'company',
    personId: 'person',
    personVersion: 3,
    phone: '111',
    homeCountryAddress: '',
    singaporeAddress: '',
    emergencyContactName: '',
    emergencyContactRelationship: '',
    emergencyContactPhone: '',
  };
  const requests: any[] = [];
  let failRefresh = true;
  const lockStates: boolean[] = [];
  const onLockedChange = (locked: boolean) => lockStates.push(locked);
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      requests.push(JSON.parse(String(init.body)));
      if (requests.length === 1) throw new Error('connection lost');
      return Response.json({ code: 0, data: { id: 'synthetic' } });
    }
    if (failRefresh) throw new Error('read unavailable');
    return Response.json({
      code: 0,
      data: String(_url).includes('scope=current')
        ? profile
        : { items: [], nextCursor: null },
    });
  };
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(
    ['own-contact-profile', 'user', 'company', 'person'],
    profile
  );
  qc.setQueryData(
    ['own-contact-history', 'user', 'company', 'person', null, null],
    { items: [], nextCursor: null }
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={qc}>
          <EmployeeContactChange
            companyId="company"
            userId="user"
            personId="person"
            onLockedChange={onLockedChange}
          />
        </QueryClientProvider>
      );
    });
    await waitForRecovery();
    const root = renderer!.root;
    const button = (label: string) =>
      root.findAllByType('button').find((b) => b.children.includes(label))!;
    await act(async () => {
      button('Request a change').props.onClick();
    });
    assert.equal(lockStates.at(-1), true);
    const inputs = root.findAllByType('input');
    await act(async () => {
      inputs[0].props.onChange({
        target: { value: ' 222222 ' },
        currentTarget: { value: ' 222222 ' },
      });
      inputs[6].props.onChange({
        target: { value: 'New number' },
        currentTarget: { value: 'New number' },
      });
    });
    await act(async () => {
      button('Submit').props.onClick();
    });
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].data.changes, { phone: '222222' });
    assert.equal(requests[0].data.personVersion, 3);
    assert.equal(requests[0].data.expectedPersonId, 'person');
    assert.match(JSON.stringify(renderer!.toJSON()), /result is unconfirmed/i);
    assert.match(JSON.stringify(renderer!.toJSON()), /may arrive later/i);
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /with HR before submitting again/i
    );
    assert.equal(lockStates.at(-1), true);
    assert.equal(button('Stop retrying').props.disabled, true);
    await act(async () => {
      button('Refresh records').props.onClick();
    });
    assert.equal(button('Stop retrying').props.disabled, true);
    failRefresh = false;
    await act(async () => {
      button('Refresh records').props.onClick();
    });
    assert.equal(button('Stop retrying').props.disabled, false);
    assert.equal(lockStates.at(-1), true);
    await act(async () => {
      button('Try again').props.onClick();
    });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1], requests[0]);
    assert.match(JSON.stringify(renderer!.toJSON()), /Request recorded/);
    assert.equal(lockStates.at(-1), false);
  } finally {
    await act(async () => {
      renderer?.unmount();
    });
    qc.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('a pending request cannot be duplicated and may be withdrawn with a reason', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const profile = {
    companyId: 'company',
    personId: 'person',
    personVersion: 3,
    phone: '111',
    homeCountryAddress: '',
    singaporeAddress: '',
    emergencyContactName: '',
    emergencyContactRelationship: '',
    emergencyContactPhone: '',
  };
  const row = {
    id: 'req',
    companyId: 'company',
    personId: 'person',
    applicantId: 'user',
    personName: 'Synthetic',
    personnelCode: null,
    snapshotFingerprint: 'a'.repeat(64),
    beforeJson: '{"phone":"111"}',
    changesJson: '{"phone":"222"}',
    reason: 'Change phone',
    status: 'pending',
    version: 1,
    createdAt: 1800000000000,
    reviewReason: null,
  };
  const commands: any[] = [];
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      commands.push(JSON.parse(String(init.body)));
      return Response.json({ code: 0, data: { id: 'req' } });
    }
    return Response.json({
      code: 0,
      data: String(url).includes('scope=current')
        ? profile
        : { items: [row], nextCursor: null },
    });
  };
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(
    ['own-contact-profile', 'user', 'company', 'person'],
    profile
  );
  qc.setQueryData(
    ['own-contact-history', 'user', 'company', 'person', null, null],
    { items: [row], nextCursor: null }
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={qc}>
          <EmployeeContactChange
            companyId="company"
            userId="user"
            personId="person"
          />
        </QueryClientProvider>
      );
    });
    await waitForRecovery();
    const root = renderer!.root;
    const buttons = (label: string) =>
      root.findAllByType('button').filter((b) => b.children.includes(label));
    assert.equal(buttons('Request a change')[0].props.disabled, true);
    await act(async () => {
      buttons('Withdraw request')[0].props.onClick();
    });
    await act(async () => {
      root.findByType('input').props.onChange({
        target: { value: 'No longer needed' },
        currentTarget: { value: 'No longer needed' },
      });
    });
    let confirmationCount = 0;
    (globalThis as any).window.confirm = () => {
      confirmationCount++;
      return false;
    };
    await act(async () => {
      buttons('Cancel')[0].props.onClick();
    });
    assert.equal(confirmationCount, 1);
    assert.equal(root.findByType('input').props.value, 'No longer needed');
    assert.equal(commands.length, 0);
    (globalThis as any).window.confirm = () => {
      confirmationCount++;
      return true;
    };
    await act(async () => {
      buttons('Cancel')[0].props.onClick();
    });
    assert.equal(confirmationCount, 2);
    assert.equal(root.findAllByType('input').length, 0);
    assert.equal(commands.length, 0);
    await act(async () => {
      buttons('Withdraw request')[0].props.onClick();
    });
    await act(async () => {
      root.findByType('input').props.onChange({
        target: { value: 'No longer needed' },
        currentTarget: { value: 'No longer needed' },
      });
    });
    await act(async () => {
      buttons('Withdraw request').at(-1)!.props.onClick();
    });
    assert.equal(commands.length, 1);
    assert.equal(commands[0].action, 'review');
    assert.equal(commands[0].data.decision, 'cancel');
    assert.equal(commands[0].data.id, 'req');
    assert.equal(commands[0].data.version, 1);
    assert.equal(commands[0].data.reason, 'No longer needed');
  } finally {
    await act(async () => {
      renderer?.unmount();
    });
    qc.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('lost contact response can be checked after reopening without storing contact details', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const profile = {
    companyId: 'company',
    personId: 'person',
    personVersion: 3,
    phone: '111',
    homeCountryAddress: '',
    singaporeAddress: '',
    emergencyContactName: '',
    emergencyContactRelationship: '',
    emergencyContactPhone: '',
  };
  const requests: any[] = [];
  let checks = 0;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      requests.push(body);
      if (body.action === 'submit') throw new Error('response lost');
      checks++;
      return Response.json({
        code: 0,
        data:
          checks === 1
            ? { outcome: 'unresolved' }
            : { outcome: 'confirmed', operation: 'submit', requestId: 'req' },
      });
    }
    return Response.json({
      code: 0,
      data: String(url).includes('scope=current')
        ? profile
        : { items: [], nextCursor: null },
    });
  };
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(
    ['own-contact-profile', 'user', 'company', 'person'],
    profile
  );
  qc.setQueryData(
    ['own-contact-history', 'user', 'company', 'person', null, null],
    { items: [], nextCursor: null }
  );
  let renderer: ReactTestRenderer | undefined;
  const mount = async () => {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={qc}>
          <EmployeeContactChange
            companyId="company"
            userId="user"
            personId="person"
          />
        </QueryClientProvider>
      );
    });
    await waitForRecovery();
  };
  try {
    await mount();
    const button = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .find((v) => v.children.includes(label))!;
    await act(async () => {
      button('Request a change').props.onClick();
    });
    const inputs = renderer!.root.findAllByType('input');
    await act(async () => {
      inputs[0].props.onChange({
        target: { value: '222222' },
        currentTarget: { value: '222222' },
      });
      inputs[6].props.onChange({
        target: { value: 'Private reason' },
        currentTarget: { value: 'Private reason' },
      });
    });
    await act(async () => {
      button('Submit').props.onClick();
    });
    assert.equal(requests.length, 1);
    assert.equal(memoryStorage.length, 1);
    const stored =
      memoryStorage.key(0)! + memoryStorage.getItem(memoryStorage.key(0)!)!;
    assert.doesNotMatch(stored, /222|Private reason|company|person|user/);
    await act(async () => {
      renderer!.unmount();
    });
    await mount();
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /Unconfirmed contact requests/
    );
    assert.equal(button('Request a change').props.disabled, true);
    await act(async () => {
      button('Check result').props.onClick();
    });
    assert.equal(requests[1].data.requestKey, requests[0].data.idempotencyKey);
    assert.equal(requests[1].action, 'recover');
    assert.match(JSON.stringify(renderer!.toJSON()), /Not confirmed yet/);
    assert.equal(memoryStorage.length, 1);
    await act(async () => {
      button('Check result').props.onClick();
    });
    assert.equal(requests[2].data.requestKey, requests[0].data.idempotencyKey);
    assert.match(JSON.stringify(renderer!.toJSON()), /Confirmed by server/);
    await act(async () => {
      button('Remove reminder').props.onClick();
    });
    assert.equal(memoryStorage.length, 0);
  } finally {
    await act(async () => {
      renderer?.unmount();
    });
    qc.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('contact recovery storage isolates identities and fails closed when writes are blocked', async () => {
  const { contactRecoveryScope, listContactRecovery, saveContactRecovery } =
    await import('../src/blocks/hr/profile-change/contact-recovery-storage');
  const scope = await contactRecoveryScope('company', 'user', 'person');
  const other = await contactRecoveryScope('company', 'other', 'person');
  const token = {
    operation: 'submit' as const,
    requestKey: crypto.randomUUID(),
  };
  saveContactRecovery(memoryStorage, scope, token);
  assert.deepEqual(listContactRecovery(memoryStorage, scope), [token]);
  assert.deepEqual(listContactRecovery(memoryStorage, other), []);
  memoryStorage.clear();
  memoryStorage.setItem = () => {
    throw new Error('storage denied');
  };
  assert.throws(() => saveContactRecovery(memoryStorage, scope, token));
  assert.equal(memoryStorage.length, 0);
});

test('contact change is not sent if the recovery marker cannot be saved', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const profile = {
    companyId: 'company',
    personId: 'person',
    personVersion: 1,
    phone: '111',
    homeCountryAddress: '',
    singaporeAddress: '',
    emergencyContactName: '',
    emergencyContactRelationship: '',
    emergencyContactPhone: '',
  };
  let posts = 0;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      posts++;
      return Response.json({ code: 0, data: { id: 'req' } });
    }
    return Response.json({
      code: 0,
      data: String(url).includes('scope=current')
        ? profile
        : { items: [], nextCursor: null },
    });
  };
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(
    ['own-contact-profile', 'user', 'company', 'person'],
    profile
  );
  qc.setQueryData(
    ['own-contact-history', 'user', 'company', 'person', null, null],
    { items: [], nextCursor: null }
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={qc}>
          <EmployeeContactChange
            companyId="company"
            userId="user"
            personId="person"
          />
        </QueryClientProvider>
      );
    });
    await waitForRecovery();
    const button = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .find((v) => v.children.includes(label))!;
    await act(async () => {
      button('Request a change').props.onClick();
    });
    const inputs = renderer!.root.findAllByType('input');
    await act(async () => {
      inputs[0].props.onChange({
        target: { value: '222222' },
        currentTarget: { value: '222222' },
      });
      inputs[6].props.onChange({
        target: { value: 'Reason' },
        currentTarget: { value: 'Reason' },
      });
    });
    memoryStorage.setItem = () => {
      throw new Error('storage disabled');
    };
    await act(async () => {
      button('Submit').props.onClick();
    });
    assert.equal(posts, 0);
    assert.ok(renderer!.root.findAllByProps({ role: 'alert' }).length);
  } finally {
    await act(async () => {
      renderer?.unmount();
    });
    qc.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('contact recovery has complete prompts for all supported languages', async () => {
  const { contactRecoveryText } =
    await import('../src/blocks/hr/profile-change/contact-recovery');
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    for (let n = 0; n < 10; n++)
      assert.ok(contactRecoveryText(locale, n), `${locale}:${n}`);
    if (locale !== 'en')
      assert.notEqual(
        contactRecoveryText(locale, 0),
        contactRecoveryText('en', 0)
      );
  }
});

test('cancelling an edited contact draft asks before discarding entered values', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const profile = {
    companyId: 'company',
    personId: 'person',
    personVersion: 1,
    phone: '111',
    homeCountryAddress: '',
    singaporeAddress: '',
    emergencyContactName: '',
    emergencyContactRelationship: '',
    emergencyContactPhone: '',
  };
  let posts = 0,
    confirmations = 0,
    accept = false;
  (globalThis as any).window.confirm = () => {
    confirmations++;
    return accept;
  };
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      posts++;
      throw new Error('unexpected write');
    }
    return Response.json({
      code: 0,
      data: String(_url).includes('scope=current')
        ? profile
        : { items: [], nextCursor: null },
    });
  };
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(
    ['own-contact-profile', 'user', 'company', 'person'],
    profile
  );
  qc.setQueryData(
    ['own-contact-history', 'user', 'company', 'person', null, null],
    { items: [], nextCursor: null }
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={qc}>
          <EmployeeContactChange
            companyId="company"
            userId="user"
            personId="person"
          />
        </QueryClientProvider>
      );
    });
    await waitForRecovery();
    const root = renderer!.root;
    const button = (label: string) =>
      root.findAllByType('button').find((b) => b.children.includes(label))!;
    await act(async () => {
      button('Request a change').props.onClick();
    });
    await act(async () => {
      button('Cancel').props.onClick();
    });
    assert.equal(confirmations, 0);
    await act(async () => {
      button('Request a change').props.onClick();
    });
    await act(async () => {
      root.findAllByType('input')[0].props.onChange({
        target: { value: '222' },
        currentTarget: { value: '222' },
      });
    });
    await act(async () => {
      button('Cancel').props.onClick();
    });
    assert.equal(confirmations, 1);
    assert.equal(root.findAllByType('input')[0].props.value, '222');
    accept = true;
    await act(async () => {
      button('Cancel').props.onClick();
    });
    assert.equal(confirmations, 2);
    assert.ok(button('Request a change'));
    assert.equal(posts, 0);
    await act(async () => {
      button('Request a change').props.onClick();
    });
    await act(async () => {
      root.findAllByType('input')[6].props.onChange({
        target: { value: 'Reason only' },
        currentTarget: { value: 'Reason only' },
      });
    });
    accept = false;
    await act(async () => {
      button('Cancel').props.onClick();
    });
    assert.equal(confirmations, 3);
    assert.equal(root.findAllByType('input')[6].props.value, 'Reason only');
  } finally {
    await act(async () => {
      renderer?.unmount();
    });
    qc.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
