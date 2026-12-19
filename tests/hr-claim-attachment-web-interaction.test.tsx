import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CompanyClaims } from '../src/blocks/hr/claims-workspace';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('upload, add and link retain the selected claim while refreshing server state', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = (globalThis as any).window;
  (globalThis as any).window = {
    location: { search: '' },
    addEventListener() {},
    removeEventListener() {},
  };
  overwriteGetLocale(() => 'en');
  const claim: any = {
    id: 'claim-1',
    personName: 'Synthetic',
    status: 'draft',
    version: 1,
    amountCents: 1200,
    currency: 'SGD',
    category: 'travel',
    display: { nameResolution: { text: 'Travel' } },
    paidCents: 0,
    allocatedCents: 0,
    draft: {
      purpose: 'Synthetic trip',
      receipts: [
        {
          occurredOn: '2026-10-29',
          merchant: 'Taxi',
          originalCurrency: 'SGD',
          originalCents: 1200,
          attachmentIds: [],
        },
      ],
    },
    attachments: [],
    capabilities: {
      edit: true,
      submit: true,
      review: false,
      refreshPolicy: false,
    },
  };
  let uploaded = false;
  const actions: string[] = [];
  globalThis.fetch = async (url, init) => {
    const address = new URL(String(url), 'http://127.0.0.1');
    if (
      init?.method === 'POST' &&
      address.pathname.endsWith('claim-receipts')
    ) {
      uploaded = true;
      return Response.json({
        code: 0,
        data: { uploadToken: '40b36b22-35ba-49ed-b68a-91833b365d3e' },
      });
    }
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      actions.push(body.action);
      assert.equal(body.input.version, claim.version);
      claim.version++;
      if (body.action === 'attachment.add') {
        uploaded = false;
        claim.attachments.push({
          id: 'attachment-1',
          mimeType: 'application/pdf',
          bytes: 3,
          state: 'active',
        });
        return Response.json({
          code: 0,
          data: {
            id: claim.id,
            version: claim.version,
            attachmentId: 'attachment-1',
          },
        });
      }
      if (body.action === 'draft.edit') claim.draft = body.input.draft;
      else throw new Error(`Unexpected action ${body.action}`);
      return Response.json({
        code: 0,
        data: { id: claim.id, version: claim.version },
      });
    }
    const view = address.searchParams.get('view');
    const data =
      view === 'configuration'
        ? {
            personId: 'person',
            capabilities: {
              create: false,
              readOwn: true,
              review: false,
              managePolicies: false,
              pay: false,
            },
            categories: [],
          }
        : view === 'own'
          ? [claim]
          : view === 'detail'
            ? structuredClone(claim)
            : view === 'duplicates'
              ? { hasPossibleDuplicate: false }
              : view === 'unlinked'
                ? {
                    items: uploaded
                      ? [
                          {
                            uploadToken: '40b36b22-35ba-49ed-b68a-91833b365d3e',
                            mimeType: 'application/pdf',
                            bytes: 3,
                            createdAt: 1,
                          },
                        ]
                      : [],
                  }
                : null;
    assert.ok(data, `Unexpected GET ${address}`);
    return Response.json({ code: 0, data });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (condition: () => boolean) => {
    for (let i = 0; i < 100 && !condition(); i++)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    assert.ok(condition(), 'expected UI state did not appear');
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <CompanyClaims
            companyId="company"
            userId="user"
            sessionId="session"
            onLock={() => {}}
          />
        </QueryClientProvider>
      );
    });
    const buttons = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .filter((b) => b.children.includes(label));
    await wait(() => buttons('Open').length > 0);
    await act(async () => buttons('Open')[0].props.onClick());
    await wait(() =>
      renderer!.root.findAllByType('input').some((x) => x.props.type === 'file')
    );
    await wait(
      () =>
        !buttons('Upload receipt')[0].props.disabled ||
        !!renderer!.root
          .findAllByType('input')
          .find((x) => x.props.type === 'file' && !x.props.disabled)
    );
    await act(async () =>
      renderer!.root
        .findAllByType('input')
        .find((x) => x.props.type === 'file')!
        .props.onChange({
          target: {
            files: [
              new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
            ],
          },
        })
    );
    await wait(() => !buttons('Upload receipt')[0].props.disabled);
    await act(async () => buttons('Upload receipt')[0].props.onClick());
    await wait(
      () =>
        buttons('Add uploaded file to draft').length > 0 &&
        !buttons('Add uploaded file to draft')[0].props.disabled
    );
    await act(async () =>
      buttons('Add uploaded file to draft')[0].props.onClick()
    );
    await wait(
      () =>
        buttons('Link receipt').length > 0 &&
        !buttons('Link receipt')[0].props.disabled
    );
    await wait(() =>
      renderer!.root
        .findAllByType('span')
        .some((node) =>
          node.children.join('').includes('Not linked to a receipt')
        )
    );
    await act(async () => buttons('Link receipt')[0].props.onClick());
    await wait(() =>
      claim.draft.receipts[0].attachmentIds.includes('attachment-1')
    );
    await wait(() =>
      renderer!.root
        .findAllByType('span')
        .some((node) => node.children.join('') === 'Receipt 1')
    );
    assert.deepEqual(actions, ['attachment.add', 'draft.edit']);
    await wait(() =>
      JSON.stringify(renderer!.toJSON()).includes('Synthetic trip')
    );
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});
