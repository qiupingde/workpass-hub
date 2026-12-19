import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readClaimReceiptImage } from '../src/lib/hr-claim-receipt-image';

const input = {
  companyId: 'tenant & other',
  requestId: 'claim/one',
  attachmentId: 'file?one',
  mimeType: 'image/png',
  signal: new AbortController().signal,
};
test('reads only an authenticated private receipt image and encodes tenant and attachment ids', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const u = new URL(String(url), 'https://example.test');
      assert.equal(u.pathname, '/api/hr/claim-receipts');
      assert.equal(u.searchParams.get('companyId'), input.companyId);
      assert.equal(u.searchParams.get('requestId'), input.requestId);
      assert.equal(u.searchParams.get('id'), input.attachmentId);
      assert.equal(init?.credentials, 'same-origin');
      assert.equal(init?.cache, 'no-store');
      assert.equal(init?.redirect, 'error');
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'image/png' },
      });
    };
    const result = await readClaimReceiptImage(input);
    assert.equal(result.type, 'image/png');
    assert.deepEqual(
      [...new Uint8Array(await result.arrayBuffer())],
      [1, 2, 3]
    );
  } finally {
    globalThis.fetch = original;
  }
});
test('rejects permission failures, redirects, mismatched content, oversized or empty files', async () => {
  const original = globalThis.fetch;
  try {
    for (const response of [
      new Response('denied', { status: 403 }),
      new Response('redirect', {
        status: 302,
        headers: { 'content-type': 'image/png' },
      }),
      new Response('wrong', { headers: { 'content-type': 'text/html' } }),
      new Response('a', {
        headers: { 'content-type': 'image/png', 'content-length': '3145729' },
      }),
      new Response(new Uint8Array(), {
        headers: { 'content-type': 'image/png' },
      }),
      new Response(new Uint8Array(3145729), {
        headers: { 'content-type': 'image/png' },
      }),
    ]) {
      globalThis.fetch = async () => response;
      await assert.rejects(readClaimReceiptImage(input));
    }
    await assert.rejects(
      readClaimReceiptImage({ ...input, mimeType: 'application/pdf' })
    );
  } finally {
    globalThis.fetch = original;
  }
});
test('aborting while receiving an image cancels the stream and returns no data', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  let cancelled = false;
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(new Uint8Array([1]));
      },
      cancel() {
        cancelled = true;
      },
    });
    globalThis.fetch = async () =>
      new Response(stream, { headers: { 'content-type': 'image/png' } });
    const pending = readClaimReceiptImage({
      ...input,
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(cancelled, true);
  } finally {
    globalThis.fetch = original;
  }
});
