import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  batchCreateDraft,
  batchCreateSchema,
} from '../src/blocks/hr/payroll-settlement/batch-create-model';
import {
  clearBatchCreate,
  readBatchCreate,
  verifyBatchCreate,
  writeBatchCreate,
} from '../src/blocks/hr/payroll-settlement/batch-create-storage';
import { createPayrollBatch } from '../src/lib/hr-payroll-batches-client';

const windowInput = {
  kind: 'regular',
  startOn: '2030-03-01',
  endOn: '2030-03-15',
  postingMonth: '2030-04',
  scheduledPayOn: '2030-04-20',
  fixedAllowancePosting: 'month_end',
} as const;
const people = [
  { personId: 'p1', name: 'One' },
  { personId: 'p2', name: 'Two' },
];
const row = (person: (typeof people)[number], pending = 0) =>
  ({
    person,
    state: 'checked',
    value: {
      personId: person.personId,
      status: 'ready',
      representation: 'payroll_windows_v2',
      sourceCurrent: true,
      canCreate: true,
      sourceFingerprint: 'a'.repeat(64),
      intentFingerprint: 'b'.repeat(64),
      period: windowInput,
      unapprovedTime: { draft: pending, submitted: 0, rejected: 0, other: 0 },
    },
  }) as any;
function memoryStorage(): Storage {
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

test('batch creation requires a complete matching preview and per-person pending acknowledgement', () => {
  const rows = [row(people[0]), row(people[1], 1)];
  assert.equal(batchCreateDraft(windowInput, people, rows, {}, true), null);
  const draft = batchCreateDraft(
    windowInput,
    people,
    rows,
    { p2: true },
    true
  )!;
  assert.ok(draft);
  assert.deepEqual(
    draft.items.map((i) => i.acknowledgePending),
    [false, true]
  );
  assert.equal(
    batchCreateDraft(windowInput, people, rows, { p2: true }, false),
    null
  );
  assert.equal(
    batchCreateDraft(windowInput, people, [rows[0]], { p2: true }, true),
    null
  );
  assert.equal(
    batchCreateDraft(
      windowInput,
      people,
      [rows[0], { ...rows[1], state: 'needs_review' }],
      { p2: true },
      true
    ),
    null
  );
  assert.equal(
    batchCreateDraft(
      { ...windowInput, endOn: '2030-03-14' },
      people,
      rows,
      { p2: true },
      true
    ),
    null
  );
  assert.equal(
    batchCreateDraft(
      windowInput,
      people,
      [
        rows[0],
        { ...rows[1], value: { ...rows[1].value, sourceFingerprint: 'bad' } },
      ],
      { p2: true },
      true
    ),
    null
  );
});

test('same-tab recovery preserves the exact unresolved request and isolates user and company', () => {
  const store = memoryStorage(),
    ctx = { userId: 'u', companyId: 'c' },
    origin = 'https://example.test';
  const request = batchCreateSchema.parse({
    ...batchCreateDraft(
      windowInput,
      people,
      [row(people[0]), row(people[1])],
      {},
      true
    ),
    idempotencyKey: 'request-key-123',
  });
  writeBatchCreate(store, origin, ctx, request);
  assert.deepEqual(readBatchCreate(store, origin, ctx), request);
  verifyBatchCreate(store, origin, ctx, request);
  assert.throws(() =>
    verifyBatchCreate(store, origin, ctx, {
      ...request,
      idempotencyKey: 'different-key',
    })
  );
  assert.equal(
    readBatchCreate(store, origin, { ...ctx, companyId: 'other' }),
    null
  );
  assert.equal(
    readBatchCreate(store, origin, { ...ctx, userId: 'other' }),
    null
  );
  assert.throws(() =>
    writeBatchCreate(store, origin, ctx, {
      ...request,
      idempotencyKey: 'different-key',
    })
  );
  assert.throws(() =>
    clearBatchCreate(store, origin, ctx, {
      ...request,
      idempotencyKey: 'different-key',
    })
  );
  assert.deepEqual(readBatchCreate(store, origin, ctx), request);
  clearBatchCreate(store, origin, ctx, request);
  assert.equal(readBatchCreate(store, origin, ctx), null);
  writeBatchCreate(store, origin, ctx, request);
  const key = store.key(0)!;
  store.setItem(key, '{invalid');
  assert.throws(() => readBatchCreate(store, origin, ctx));
  assert.equal(store.getItem(key), '{invalid');
  const broken = memoryStorage();
  broken.setItem = () => {
    throw Error('denied');
  };
  assert.throws(() => writeBatchCreate(broken, origin, ctx, request));
});

test('repeating create sends the same key and rejects malformed success responses', async () => {
  const original = globalThis.fetch,
    calls: string[] = [];
  let response: unknown = { id: 'batch-id', version: 1 };
  globalThis.fetch = async (_url, init) => {
    calls.push(String(init?.body));
    return Response.json({ code: 0, data: response });
  };
  try {
    const data = batchCreateSchema.parse({
      ...batchCreateDraft(
        windowInput,
        people,
        [row(people[0]), row(people[1])],
        {},
        true
      ),
      idempotencyKey: 'request-key-123',
    });
    await createPayrollBatch('c', data);
    await createPayrollBatch('c', data);
    assert.equal(calls[0], calls[1]);
    response = { id: 'batch-id', version: 2 };
    await assert.rejects(createPayrollBatch('c', data));
  } finally {
    globalThis.fetch = original;
  }
});
