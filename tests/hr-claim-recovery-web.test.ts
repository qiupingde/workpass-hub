import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

import {
  parseRecoverableUploads,
  recoveryAllowsNewWork,
  recoveryQueryKey,
} from '../src/blocks/hr/claims/recovery';
import { recoveryCopyFor } from '../src/blocks/hr/claims/recovery-copy';
import { apiGet } from '../src/lib/api-client';

const id = '40b36b22-35ba-49ed-b68a-91833b365d3e';
const item = {
  uploadToken: id,
  mimeType: 'application/pdf',
  bytes: 1024,
  createdAt: 1793491200000,
};

test('recovery accepts only bounded valid owned-upload responses', () => {
  assert.deepEqual(parseRecoverableUploads({ items: [item] }), [item]);
  for (const value of [
    null,
    {},
    { items: [item, item] },
    { items: [{ ...item, bytes: 0 }] },
    { items: [{ ...item, mimeType: 'text/html' }] },
    { items: [{ ...item, uploadToken: 'bad' }] },
    { items: [{ ...item, createdAt: '2026-11-01' }] },
    { items: Array(21).fill(item) },
  ])
    assert.throws(() => parseRecoverableUploads(value));
});

test('loading, failed, unlinked or unassociated files block new upload and submission', () => {
  const ready = {
    success: true,
    fetching: false,
    count: 0,
    unassociated: false,
    staged: false,
  };
  assert.equal(recoveryAllowsNewWork(ready), true);
  for (const value of [
    { success: false },
    { fetching: true },
    { count: 1 },
    { unassociated: true },
    { staged: true },
  ])
    assert.equal(recoveryAllowsNewWork({ ...ready, ...value }), false);
});

test('a delayed prior company/draft response cannot become the current query data', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let resolveOld!: (value: (typeof item)[]) => void;
  let resolveNew!: (value: (typeof item)[]) => void;
  const old = new Promise<(typeof item)[]>((r) => {
    resolveOld = r;
  });
  const current = new Promise<(typeof item)[]>((r) => {
    resolveNew = r;
  });
  const key = (company: string, draft: string) =>
    recoveryQueryKey('user', 'session', company, draft, 1);
  const observer = new QueryObserver(client, {
    queryKey: key('A', 'draft-A'),
    queryFn: () => old,
  });
  const off = observer.subscribe(() => {});
  observer.setOptions({
    queryKey: key('B', 'draft-B'),
    queryFn: () => current,
  });
  resolveOld([item]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(observer.getCurrentResult().data, undefined);
  resolveNew([]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(observer.getCurrentResult().data, []);
  off();
  client.clear();
});

test('all supported locales have the recovery and retention copy', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    for (let index = 0; index < 5; index++)
      assert.ok(recoveryCopyFor(locale, index), `${locale}:${index}`);
    assert.match(recoveryCopyFor(locale, 1), /%1\$s.*%2\$d.*%3\$s/);
  }
});

test('recovery keys isolate every login, tenant, draft and refresh revision', () => {
  const make = (parts: [string, string, string, string, number]) =>
    JSON.stringify(recoveryQueryKey(...parts));
  const baseline: [string, string, string, string, number] = [
    'u',
    's',
    'c',
    'd',
    1,
  ];
  const variants: [string, string, string, string, number][] = [
    ['u2', 's', 'c', 'd', 1],
    ['u', 's2', 'c', 'd', 1],
    ['u', 's', 'c2', 'd', 1],
    ['u', 's', 'c', 'd2', 1],
    ['u', 's', 'c', 'd', 2],
  ];
  assert.equal(new Set([baseline, ...variants].map(make)).size, 6);
});

test('old server error makes the actual recovery query fail closed', async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ code: -1, message: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const queryKey = recoveryQueryKey('u', 's', 'c', 'd', 1);
  try {
    await assert.rejects(
      client.fetchQuery({
        queryKey,
        queryFn: async () =>
          parseRecoverableUploads(
            await apiGet('/api/hr/claim-receipts?view=unlinked')
          ),
      })
    );
    const result = client.getQueryState(queryKey);
    assert.equal(
      recoveryAllowsNewWork({
        success: result?.status === 'success',
        fetching: false,
        count: 0,
        unassociated: false,
        staged: false,
      }),
      false
    );
    assert.equal(result?.status, 'error');
  } finally {
    globalThis.fetch = previousFetch;
    client.clear();
  }
});
