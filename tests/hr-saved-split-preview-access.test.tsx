import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SavedSplitPreview } from '../src/blocks/hr/bank-export-workspace/saved-split-preview';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('a rule refresh hides and invalidates an earlier payment preview on access denial', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let denied = false,
    release: (() => void) | undefined;
  let deferPreview = false,
    releasePreview: (() => void) | undefined;
  globalThis.fetch = async (_url, init) => {
    const input = JSON.parse(String(init?.body));
    if (input.action === 'splitRule.list') {
      if (denied) {
        await new Promise<void>((r) => {
          release = r;
        });
        return Response.json(
          { code: -1, message: 'Forbidden' },
          { status: 403 }
        );
      }
      return Response.json({
        code: 0,
        data: [
          {
            id: 'rule',
            version: 1,
            revision: 1,
            isCurrent: true,
            startsOn: '2000-01-01',
            endsOn: null,
            lines: [{ key: 'cash', method: 'cash' }],
            expectedAccounts: [],
          },
        ],
      });
    }
    if (input.action === 'splitRule.preview') {
      if (deferPreview)
        await new Promise<void>((r) => {
          releasePreview = r;
        });
      return Response.json({
        code: 0,
        data: {
          ...input,
          advisory: true,
          ruleRevision: 1,
          lines: [
            { key: 'cash', method: 'cash', amountCents: input.amountCents },
          ],
        },
      });
    }
    if (input.action === 'splitPlan.page')
      return Response.json({
        code: 0,
        data: { active: null, items: [], nextCursor: null },
      });
    throw Error('Unexpected synthetic request');
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const data = {
    eligiblePayrolls: [
      {
        id: 'payroll',
        personId: 'person',
        employeeName: 'Synthetic',
        period: '2030-01',
        currency: 'SGD',
        version: 1,
        payableCents: 50000,
      },
    ],
    beneficiaries: [],
  } as any;
  let renderer: ReactTestRenderer | undefined;
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(check(), 'expected UI state');
  };
  const text = () => JSON.stringify(renderer!.toJSON());
  const previewText = () =>
    renderer!.root
      .findAllByProps({ role: 'status' })
      .flatMap((n) => n.findAllByType('p').map((p) => p.children.join('')))
      .join(' ');
  const button = (label: string) =>
    renderer!.root
      .findAllByType('button')
      .find((b) => b.children.includes(label))!;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <SavedSplitPreview
            identityScope="synthetic-session"
            companyId="company"
            data={data}
            canCreate
            busy={false}
            submit={async () => ({})}
          />
        </QueryClientProvider>
      );
    });
    await act(async () => {
      renderer!.root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'payroll' } });
    });
    await wait(() => text().includes('2000-01-01'));
    await act(async () => {
      renderer!.root
        .findAllByType('select')[1]
        .props.onChange({ target: { value: 'rule' } });
      renderer!.root
        .findAllByType('input')
        .find((x) => x.props.inputMode === 'decimal')!
        .props.onChange({ target: { value: '100.01' } });
    });
    await act(async () => {
      button('Calculate preview').props.onClick();
    });
    await wait(() => previewText().includes('100.01'));
    denied = true;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = client.refetchQueries({ queryKey: ['hr-split-rules'] });
    });
    await wait(() => !!release);
    await wait(() => !previewText().includes('100.01'));
    assert.equal(button('Calculate preview').props.disabled, true);
    await act(async () => {
      release!();
      await pending;
    });
    await wait(() => text().includes('Could not load rules'));
    assert.doesNotMatch(previewText(), /100\.01/);
    assert.equal(button('Calculate preview').props.disabled, true);
    assert.equal(button('Save unreserved draft').props.disabled, true);
    denied = false;
    await act(async () => {
      renderer!.root
        .findByProps({ role: 'alert' })
        .findByType('button')
        .props.onClick();
    });
    await wait(() => !button('Calculate preview').props.disabled);
    assert.doesNotMatch(previewText(), /100\.01/);
    assert.equal(button('Save unreserved draft').props.disabled, true);
    deferPreview = true;
    release = undefined;
    await act(async () => {
      button('Calculate preview').props.onClick();
    });
    await wait(() => !!releasePreview);
    denied = true;
    await act(async () => {
      pending = client.refetchQueries({ queryKey: ['hr-split-rules'] });
    });
    await wait(() => !!release);
    await act(async () => {
      releasePreview!();
    });
    await act(async () => {
      release!();
      await pending;
    });
    await wait(() => text().includes('Could not load rules'));
    assert.doesNotMatch(previewText(), /100\.01/);
    denied = false;
    await act(async () => {
      renderer!.root
        .findByProps({ role: 'alert' })
        .findByType('button')
        .props.onClick();
    });
    await wait(() => !button('Calculate preview').props.disabled);
    assert.doesNotMatch(previewText(), /100\.01/);
    assert.equal(button('Save unreserved draft').props.disabled, true);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
