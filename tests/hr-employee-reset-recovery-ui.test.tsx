import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create } from 'react-test-renderer';

import { EmployeeResetRecoveryPanel } from '../src/blocks/hr/workspace/employee-reset-recovery-panel';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('reset recovery displays a password-free receipt and only acknowledges a terminal result', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let forgotten = false,
    resolved = false,
    checks = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.expectedSessionId, 's1');
    assert.equal(body.action, 'resetReceipt');
    assert.equal(body.data.requestKey, 'operation-key');
    checks++;
    return Response.json({
      code: 0,
      data: {
        status: 'reset',
        result: {
          personId: 'p1',
          employeeNumber: 'E-101',
          requiresPasswordChange: true,
        },
      },
    });
  };
  const recovery = {
    ready: true,
    error: false,
    tokens: ['operation-key'],
    remember: () => {},
    forget: () => {
      forgotten = true;
    },
  };
  let renderer: ReturnType<typeof create> | undefined;
  try {
    await act(async () => {
      renderer = create(
        <EmployeeResetRecoveryPanel
          companyId="c1"
          sessionId="s1"
          recovery={recovery}
          storageProblem={false}
          disabled={false}
          onDenied={() => assert.fail('denied')}
          onResolved={() => {
            resolved = true;
          }}
        />
      );
    });
    assert.equal(
      renderer!.root
        .findAllByType('button')
        .some((x) => x.props.children === 'Acknowledge'),
      false
    );
    await act(async () => {
      renderer!.root
        .findAllByType('button')
        .find((x) => x.props.children === 'Check status')!
        .props.onClick();
      await new Promise((r) => setTimeout(r, 20));
    });
    const content = JSON.stringify(renderer!.toJSON());
    assert.match(content, /Password reset completed/);
    assert.match(content, /cannot be recovered/);
    assert.equal(checks, 1);
    assert.equal(
      renderer!.root
        .findAllByType('button')
        .find((x) => x.props.children === 'Cancel request')!.props.disabled,
      true
    );
    await act(async () => {
      renderer!.root
        .findAllByType('button')
        .find((x) => x.props.children === 'Acknowledge')!
        .props.onClick();
    });
    assert.equal(forgotten, true);
    assert.equal(resolved, true);
  } finally {
    await act(async () => renderer?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
