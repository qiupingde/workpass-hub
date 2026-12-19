import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  FamilyRecoveryCandidate,
  familyRecoveryText,
  useFamilyRecovery,
  type FamilyRecoveryController,
} from '../src/blocks/hr/profile-change/family-recovery-candidate';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('recovery messages exist for all supported languages', () => {
  for (const locale of supportedLocales)
    for (let i = 0; i < 10; i++)
      assert.ok(familyRecoveryText(locale, i)?.trim());
});

test('recovery token survives remount and is hidden from another employee identity', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = (globalThis as any).window;
  const entries = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (k) => entries.get(k) ?? null,
    key: (i) => [...entries.keys()][i] ?? null,
    removeItem: (k) => {
      entries.delete(k);
    },
    setItem: (k, v) => {
      entries.set(k, v);
    },
  };
  (globalThis as any).window = Object.assign(new EventTarget(), {
    localStorage: storage,
  });
  let current!: FamilyRecoveryController, ui!: ReactTestRenderer;
  function Probe({ user }: { user: string }) {
    current = useFamilyRecovery(true, 'company', user, 'person');
    return null;
  }
  const token = {
    operation: 'submit' as const,
    requestKey: '7a000000-0000-4000-8000-000000000000',
  };
  try {
    await act(async () => {
      ui = create(<Probe user="one" />);
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(current.ready, true);
    await act(async () => {
      current.remember(token);
    });
    assert.deepEqual(current.tokens, [token]);
    await act(async () => ui.unmount());
    await act(async () => {
      ui = create(<Probe user="other" />);
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(current.ready, true);
    assert.deepEqual(current.tokens, []);
    await act(async () => ui.unmount());
    await act(async () => {
      ui = create(<Probe user="one" />);
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.deepEqual(current.tokens, [token]);
    await act(async () => {
      current.forget(token);
    });
    assert.deepEqual(current.tokens, []);
  } finally {
    await act(async () => ui?.unmount());
    (globalThis as any).window = oldWindow;
  }
});
test('unresolved receipt is never presented as failure and removal requires confirmation', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldWindow = (globalThis as any).window,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let allow = false,
    forgotten = 0,
    confirmed = false;
  (globalThis as any).window = { confirm: () => allow };
  const token = {
    operation: 'submit' as const,
    requestKey: '7a000000-0000-4000-8000-000000000000',
  };
  globalThis.fetch = async () =>
    Response.json({
      code: 0,
      data: confirmed
        ? {
            outcome: 'confirmed',
            operation: 'submit',
            requestId: 'request',
            version: 1,
          }
        : { outcome: 'unresolved' },
    });
  let ui!: ReactTestRenderer;
  const button = (label: string) =>
    ui.root
      .findAllByType('button')
      .find((x) =>
        x.children.some((v) => typeof v === 'string' && v.includes(label))
      )!;
  try {
    await act(async () => {
      ui = create(
        <FamilyRecoveryCandidate
          companyId="company"
          controller={{
            ready: true,
            error: false,
            tokens: [token],
            remember: () => {},
            forget: () => forgotten++,
          }}
          disabled={false}
          onAccessDenied={() => {}}
        />
      );
    });
    await act(async () => {
      button('Check result').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.match(JSON.stringify(ui.toJSON()), /may still complete/);
    await act(async () => {
      button('Remove reminder').props.onClick();
    });
    assert.equal(forgotten, 0);
    confirmed = true;
    await act(async () => {
      button('Check result').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.match(JSON.stringify(ui.toJSON()), /Confirmed by server/);
    await act(async () => {
      button('Remove reminder').props.onClick();
    });
    assert.equal(forgotten, 1);
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});
