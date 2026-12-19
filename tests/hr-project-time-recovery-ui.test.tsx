import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useProjectTimeRecovery } from '../src/blocks/hr/workspace/project-time-recovery';
import { ProjectTimeRecoveryPanel } from '../src/blocks/hr/workspace/project-time-recovery-panel';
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

test('unconfirmed operation survives a remount and is shared by same-identity views', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = (globalThis as any).window;
  const target = new EventTarget() as any;
  target.localStorage = new MemoryStorage();
  (globalThis as any).window = target;
  const operation = crypto.randomUUID();
  function View({ name }: { name: string }) {
    const recovery = useProjectTimeRecovery('company', 'actor');
    return (
      <div>
        <span>{`${name}:${!recovery.ready ? 'loading' : recovery.tokens.length}`}</span>
        <button onClick={() => recovery.remember(operation)}>remember</button>
        <button onClick={() => recovery.forget(operation)}>forget</button>
      </div>
    );
  }
  let renderer: ReactTestRenderer | undefined;
  const wait = async (expected: string) => {
    for (
      let i = 0;
      i < 100 && !JSON.stringify(renderer?.toJSON()).includes(expected);
      i++
    )
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(JSON.stringify(renderer?.toJSON()).includes(expected));
  };
  try {
    await act(async () => {
      renderer = create(
        <>
          <View name="a" />
          <View name="b" />
        </>
      );
    });
    await wait('a:0');
    await wait('b:0');
    await act(async () =>
      renderer!.root.findAllByType('button')[0]!.props.onClick()
    );
    await wait('a:1');
    await wait('b:1');
    await act(async () => renderer?.unmount());
    await act(async () => {
      renderer = create(<View name="again" />);
    });
    await wait('again:1');
    await act(async () =>
      renderer!.root.findAllByType('button')[1]!.props.onClick()
    );
    await wait('again:0');
  } finally {
    await act(async () => renderer?.unmount());
    (globalThis as any).window = oldWindow;
  }
});

test('receipt check retains unresolved reminder then confirms and clears it', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = (globalThis as any).window,
    oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  const target = new EventTarget() as any;
  target.localStorage = new MemoryStorage();
  target.confirm = () => true;
  (globalThis as any).window = target;
  overwriteGetLocale(() => 'en');
  let calls = 0;
  globalThis.fetch = async () =>
    Response.json({
      code: 0,
      data: { outcome: ++calls === 1 ? 'unresolved' : 'confirmed' },
    });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const operation = crypto.randomUUID();
  function View() {
    const recovery = useProjectTimeRecovery('company', 'actor');
    return (
      <>
        <button onClick={() => recovery.remember(operation)}>seed</button>
        <ProjectTimeRecoveryPanel
          companyId="company"
          userId="actor"
          sessionId="session"
          controller={recovery}
          disabled={false}
        />
      </>
    );
  }
  let renderer: ReactTestRenderer | undefined;
  const wait = async (text: string) => {
    for (
      let i = 0;
      i < 100 && !JSON.stringify(renderer?.toJSON()).includes(text);
      i++
    )
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(JSON.stringify(renderer?.toJSON()).includes(text), text);
  };
  const button = (text: string) =>
    renderer!.root
      .findAllByType('button')
      .find((b) => b.children.includes(text));
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <View />
        </QueryClientProvider>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    await act(async () => button('seed')!.props.onClick());
    await wait('Unconfirmed project allocations');
    await act(async () => button('Check result')!.props.onClick());
    await wait('Not confirmed. The original request may still complete.');
    assert.ok(button('Check result'));
    await act(async () => button('Check result')!.props.onClick());
    await wait(
      'The server confirmed the save. Refresh the summary to see the current allocation.'
    );
    assert.equal(button('Check result'), undefined);
    assert.equal(calls, 2);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
    (globalThis as any).window = oldWindow;
  }
});
