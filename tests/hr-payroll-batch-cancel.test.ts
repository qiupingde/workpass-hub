import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cancelBatchSchema,
  clearBatchCancel,
  readBatchCancel,
  verifyBatchCancel,
  writeBatchCancel,
} from '../src/blocks/hr/payroll-settlement/batch-cancel-storage';
import { cancelPayrollBatch } from '../src/lib/hr-payroll-batches-client';

function storage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
    key: (index) => [...data.keys()][index] ?? null,
  };
}
test('cancellation recovery preserves its key and refuses changed records or identities', () => {
  const store = storage(),
    ctx = { userId: 'u', companyId: 'c' },
    origin = 'https://example.test';
  const request = cancelBatchSchema.parse({
    id: 'batch',
    version: 1,
    reason: '  Correct schedule  ',
    idempotencyKey: 'cancel-key-123',
  });
  assert.equal(request.reason, 'Correct schedule');
  writeBatchCancel(store, origin, ctx, request);
  assert.deepEqual(readBatchCancel(store, origin, ctx), request);
  assert.equal(
    readBatchCancel(store, origin, { ...ctx, userId: 'other' }),
    null
  );
  assert.equal(
    readBatchCancel(store, origin, { ...ctx, companyId: 'other' }),
    null
  );
  assert.throws(() => writeBatchCancel(store, origin, ctx, request));
  assert.throws(() =>
    verifyBatchCancel(store, origin, ctx, { ...request, reason: 'changed' })
  );
  assert.throws(() =>
    clearBatchCancel(store, origin, ctx, {
      ...request,
      idempotencyKey: 'different-key',
    })
  );
  assert.deepEqual(readBatchCancel(store, origin, ctx), request);
  clearBatchCancel(store, origin, ctx, request);
  assert.equal(readBatchCancel(store, origin, ctx), null);
  assert.throws(() => verifyBatchCancel(store, origin, ctx, request));
  const broken = storage();
  broken.setItem = () => {
    throw Error('denied');
  };
  assert.throws(() => writeBatchCancel(broken, origin, ctx, request));
});
test('retry sends identical cancellation and validates the returned identity and version', async () => {
  const original = globalThis.fetch,
    calls: string[] = [];
  let response: unknown = { id: 'batch', version: 2, status: 'cancelled' };
  globalThis.fetch = async (_url, init) => {
    calls.push(String(init?.body));
    return Response.json({ code: 0, data: response });
  };
  try {
    const request = cancelBatchSchema.parse({
      id: 'batch',
      version: 1,
      reason: 'Schedule',
      idempotencyKey: 'cancel-key-123',
    });
    await cancelPayrollBatch('company', request);
    await cancelPayrollBatch('company', request);
    assert.equal(calls[0], calls[1]);
    response = { id: 'other', version: 2, status: 'cancelled' };
    await assert.rejects(cancelPayrollBatch('company', request));
    response = { id: 'batch', version: 3, status: 'cancelled' };
    await assert.rejects(cancelPayrollBatch('company', request));
  } finally {
    globalThis.fetch = original;
  }
});
