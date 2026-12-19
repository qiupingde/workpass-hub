import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SplitRuleEditor } from '../src/blocks/hr/bank-export-workspace/split-rule-editor';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('denied rule refresh clears selected payment proportions and requires reselection', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let denied = false,
    release: (() => void) | undefined;
  globalThis.fetch = async () => {
    if (denied) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return Response.json({ code: -1, message: 'Forbidden' }, { status: 403 });
    }
    return Response.json({
      code: 0,
      data: [
        {
          id: 'rule',
          version: 1,
          revision: 3,
          isCurrent: true,
          startsOn: '2031-03-17',
          endsOn: null,
          lines: [
            { key: 'cash', method: 'cash', basisPoints: 7300 },
            { key: 'cheque', method: 'cheque', basisPoints: 2700 },
          ],
          expectedAccounts: [],
        },
      ],
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const text = () => JSON.stringify(renderer!.toJSON());
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(check(), 'expected UI state');
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <SplitRuleEditor
            identityScope="session"
            companyId="company"
            data={
              {
                people: [{ id: 'person', fullName: 'Synthetic employee' }],
                beneficiaries: [],
              } as any
            }
            busy={false}
            canConfigure
            submit={async () => ({})}
          />
        </QueryClientProvider>
      );
    });
    await act(async () => {
      renderer!.root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'person' } });
    });
    await wait(() => text().includes('2031-03-17'));
    await act(async () => {
      renderer!.root
        .findAllByType('select')[1]
        .props.onChange({ target: { value: 'rule' } });
    });
    assert.match(text(), /"value":"73"/);
    denied = true;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = client.refetchQueries({ queryKey: ['hr-split-rules'] });
    });
    await wait(() => !!release);
    await wait(() => !/2031-03-17|"value":"73"/.test(text()));
    assert.doesNotMatch(text(), /2031-03-17|"value":"73"/);
    await act(async () => {
      release!();
      await pending;
    });
    await wait(
      () => renderer!.root.findAllByProps({ role: 'alert' }).length > 0
    );
    assert.doesNotMatch(text(), /2031-03-17|"value":"73"/);
    denied = false;
    await act(async () => {
      await client.refetchQueries({ queryKey: ['hr-split-rules'] });
    });
    await wait(() => text().includes('2031-03-17'));
    assert.doesNotMatch(text(), /"value":"73"/);
    assert.equal(renderer!.root.findAllByType('select')[1].props.value, '');
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
