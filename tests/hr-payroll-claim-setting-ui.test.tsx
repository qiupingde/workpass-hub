import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  claimSettingJournalKey,
  readClaimSettingJournal,
  writeClaimSettingJournal,
} from '../src/blocks/hr/tenant-templates/payroll-claim-recovery';
import {
  payrollClaimLabels,
  PayrollClaimSetting,
} from '../src/blocks/hr/tenant-templates/payroll-claim-setting';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

function installTestWindow() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const records = new Map<string, string>();
  const storage = {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => {
      records.set(key, value);
    },
    removeItem: (key: string) => {
      records.delete(key);
    },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { origin: 'http://localhost' },
      sessionStorage: storage,
    },
  });
  return {
    records,
    storage,
    restore: () => {
      if (previous) Object.defineProperty(globalThis, 'window', previous);
      else Reflect.deleteProperty(globalThis, 'window');
    },
  };
}

test('all supported languages provide complete payroll claim setting labels', () => {
  const english = payrollClaimLabels('en');
  for (const locale of supportedLocales) {
    const labels = payrollClaimLabels(locale);
    for (const key of Object.keys(english) as Array<keyof typeof english>)
      assert.ok(labels[key].trim(), `${locale}:${key}`);
    if (locale !== 'en')
      assert.notEqual(labels.description, english.description);
  }
});

test('setting recovery is scoped to user, origin and company and rejects corruption', () => {
  const browser = installTestWindow();
  try {
    const identity = {
      origin: 'http://localhost',
      userId: 'one',
      companyId: 'company',
    };
    const request = {
      enabled: true,
      version: 0,
      reason: 'Synthetic',
      idempotencyKey: 'synthetic-key',
    };
    writeClaimSettingJournal(
      browser.storage as unknown as Storage,
      identity,
      request
    );
    assert.deepEqual(
      readClaimSettingJournal(browser.storage as unknown as Storage, identity),
      request
    );
    assert.equal(
      readClaimSettingJournal(browser.storage as unknown as Storage, {
        ...identity,
        companyId: 'other',
      }),
      null
    );
    assert.equal(
      readClaimSettingJournal(browser.storage as unknown as Storage, {
        ...identity,
        userId: 'other',
      }),
      null
    );
    assert.equal(
      readClaimSettingJournal(browser.storage as unknown as Storage, {
        ...identity,
        origin: 'http://other',
      }),
      null
    );
    browser.records.set(claimSettingJournalKey(identity), '{corrupt');
    assert.throws(() =>
      readClaimSettingJournal(browser.storage as unknown as Storage, identity)
    );
    assert.equal(browser.records.has(claimSettingJournalKey(identity)), true);
  } finally {
    browser.restore();
  }
});

test('setting form retries an unknown result with the same key and warns when platform disabled', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  const browser = installTestWindow();
  overwriteGetLocale(() => 'en');
  const sent: any[] = [];
  let saved = false;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)));
      if (sent.length === 1) throw new Error('synthetic response lost');
      if (sent.length === 2) return Response.json({ code: 0 });
      saved = true;
      return Response.json({ code: 0, data: { id: 'company' } });
    }
    return Response.json({
      code: 0,
      data: { enabled: saved, version: saved ? 1 : 0, platformEnabled: false },
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 100 && !predicate(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(predicate(), 'Expected UI state');
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <PayrollClaimSetting
            userId="user"
            sessionId="session"
            companyId="company"
          />
        </QueryClientProvider>
      );
    });
    let root = renderer!.root;
    const button = (text: string) =>
      root.findAllByType('button').find((b) => b.children.includes(text));
    await wait(() => !!button('Save setting'));
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /platform has not enabled/
    );
    await act(async () => {
      root.findByType('select').props.onChange({ target: { value: 'true' } });
      root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Synthetic reason' } });
    });
    await act(async () => button('Save setting')!.props.onClick());
    await wait(() => !!button('Retry'));
    assert.equal(root.findByType('select').props.disabled, true);
    assert.equal(sent.length, 1);
    assert.equal(browser.records.size, 1);
    await act(async () => renderer!.unmount());
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <PayrollClaimSetting
            userId="user"
            sessionId="session"
            companyId="company"
          />
        </QueryClientProvider>
      );
    });
    root = renderer!.root;
    await wait(() => !!button('Retry'));
    await act(async () => button('Retry')!.props.onClick());
    await wait(() => sent.length === 2 && !!button('Retry'));
    assert.equal(browser.records.size, 1);
    await act(async () => button('Retry')!.props.onClick());
    await wait(() => saved && root.findByType('select').props.value === 'true');
    assert.equal(sent.length, 3);
    assert.deepEqual(sent[1], sent[0]);
    assert.deepEqual(sent[2], sent[0]);
    assert.equal(sent[0].companyId, 'company');
    assert.equal(sent[0].data.reason, 'Synthetic reason');
    assert.equal(browser.records.size, 0);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
    browser.restore();
  }
});

test('a confirmed settings conflict requires refresh before another save', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  const browser = installTestWindow();
  overwriteGetLocale(() => 'en');
  let reads = 0,
    posts = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      posts++;
      return Response.json(
        { code: -1, message: 'Settings changed' },
        { status: 409 }
      );
    }
    reads++;
    return Response.json({
      code: 0,
      data: {
        enabled: reads > 1,
        version: reads > 1 ? 1 : 0,
        platformEnabled: true,
      },
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 100 && !predicate(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(predicate(), 'Expected UI state');
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <PayrollClaimSetting
            userId="user"
            sessionId="session"
            companyId="company"
          />
        </QueryClientProvider>
      );
    });
    const root = renderer!.root;
    const button = (text: string) =>
      root.findAllByType('button').find((b) => b.children.includes(text));
    await wait(() => !!button('Save setting'));
    await act(async () => {
      root.findByType('select').props.onChange({ target: { value: 'true' } });
      root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Synthetic reason' } });
    });
    await act(async () => button('Save setting')!.props.onClick());
    await wait(() => !!button('Retry'));
    assert.equal(root.findByType('select').props.disabled, true);
    await act(async () => button('Retry')!.props.onClick());
    await wait(
      () => reads > 1 && root.findByType('select').props.value === 'true'
    );
    assert.equal(posts, 1);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
    browser.restore();
  }
});

test('unavailable browser storage blocks the setting write before it is sent', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  const browser = installTestWindow();
  browser.storage.setItem = () => {
    throw new Error('Synthetic blocked storage');
  };
  overwriteGetLocale(() => 'en');
  let posts = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') posts++;
    return Response.json({
      code: 0,
      data: { enabled: false, version: 0, platformEnabled: true },
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 100 && !predicate(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(predicate(), 'Expected UI state');
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <PayrollClaimSetting
            userId="user"
            sessionId="session"
            companyId="company"
          />
        </QueryClientProvider>
      );
    });
    const root = renderer!.root;
    const button = (text: string) =>
      root.findAllByType('button').find((b) => b.children.includes(text));
    await wait(() => !!button('Save setting'));
    await act(async () => {
      root.findByType('select').props.onChange({ target: { value: 'true' } });
      root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Synthetic reason' } });
    });
    await act(async () => button('Save setting')!.props.onClick());
    await wait(() =>
      JSON.stringify(renderer!.toJSON()).includes(
        'recovery record is unavailable'
      )
    );
    assert.equal(posts, 0);
    assert.equal(root.findByType('select').props.disabled, true);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
    browser.restore();
  }
});
