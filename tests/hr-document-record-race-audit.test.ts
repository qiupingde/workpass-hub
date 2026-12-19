import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd();
const dir = await mkdtemp(join(tmpdir(), 'workpass-doc-record-race-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-document-race-test-not-a-real-secret',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const dispose =
  process.env.HR_DOCUMENTS_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrRecord, hrDocument } =
  await import('../src/config/db/hr-core-schema');
const { hrAdvance, hrPayroll, hrPayment } =
  await import('../src/config/db/hr-operations-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { uploadDocument } = await import('../src/server/hr/documents');
await db().insert(user).values({
  id: 'owner',
  name: 'Synthetic owner',
  email: 'owner@synthetic.test',
});
const company = await createCompany('owner', { name: 'Synthetic documents' });
const ctx = await getContext('owner', company.id);
const person = await coreCommand(ctx, 'person.save', {
  fullName: 'Synthetic person',
});
const sourceChanged = (error: unknown) =>
  error instanceof Error &&
  error.message === 'Source record changed. Reload and try again.';
const recordVersionChanged = (error: unknown) =>
  error instanceof Error &&
  error.message === 'Record changed. Reload before saving.';
process.chdir(dir);
after(async () => {
  process.chdir(project);
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});

test('attachment is rejected if its linked record disappears after lookup', async () => {
  const source = await coreCommand(ctx, 'record.save', {
    personId: person.id,
    kind: 'insurance',
    title: 'Synthetic policy',
  });
  const data = new FormData();
  data.set('personId', person.id);
  data.set('kind', 'insurance');
  data.set('sourceType', 'record');
  data.set('sourceId', source.id);
  data.set(
    'file',
    new File(['%PDF-1.7\nSynthetic\n%%EOF'], 'test.pdf', {
      type: 'application/pdf',
    })
  );
  const q = db();
  const original = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(hrRecord).where(eq(hrRecord.id, source.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(uploadDocument(ctx, data), sourceChanged);
  } finally {
    q.batch = original;
  }
  assert.equal(intercepted, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrDocument)
        .where(eq(hrDocument.sourceId, source.id))
    ).length,
    0
  );
  assert.deepEqual(await readdir(join(dir, 'data', 'hr-files')), []);
});

test('attachment is rejected if its linked record version changes after lookup', async () => {
  const source = await coreCommand(ctx, 'record.save', {
    personId: person.id,
    kind: 'insurance',
    title: 'Synthetic changing policy',
  });
  const data = new FormData();
  data.set('personId', person.id);
  data.set('kind', 'insurance');
  data.set('sourceType', 'record');
  data.set('sourceId', source.id);
  data.set(
    'file',
    new File(['%PDF-1.7\nSynthetic\n%%EOF'], 'test.pdf', {
      type: 'application/pdf',
    })
  );
  const q = db();
  const original = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q
      .update(hrRecord)
      .set({ version: source.version + 1 })
      .where(eq(hrRecord.id, source.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(uploadDocument(ctx, data), recordVersionChanged);
  } finally {
    q.batch = original;
  }
  assert.equal(intercepted, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrDocument)
        .where(eq(hrDocument.sourceId, source.id))
    ).length,
    0
  );
  assert.deepEqual(await readdir(join(dir, 'data', 'hr-files')), []);
});

test('financial receipt is rejected if its advance disappears after lookup', async () => {
  const advance = (await operationsCommand(ctx, 'advance.create', {
    personId: person.id,
    amountCents: 1000,
    occurredOn: '2026-10-01',
    reason: 'Synthetic advance for receipt',
    idempotencyKey: 'receipt-race-advance',
  })) as any;
  const data = new FormData();
  data.set('personId', person.id);
  data.set('kind', 'payment_receipt');
  data.set('sourceType', 'advance');
  data.set('sourceId', advance.id);
  data.set(
    'file',
    new File(['%PDF-1.7\nSynthetic\n%%EOF'], 'receipt.pdf', {
      type: 'application/pdf',
    })
  );
  const q = db();
  const original = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(hrAdvance).where(eq(hrAdvance.id, advance.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(uploadDocument(ctx, data), sourceChanged);
  } finally {
    q.batch = original;
  }
  assert.equal(intercepted, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrDocument)
        .where(eq(hrDocument.sourceId, advance.id))
    ).length,
    0
  );
  assert.deepEqual(await readdir(join(dir, 'data', 'hr-files')), []);
});

for (const kind of ['advance', 'payroll', 'payment'] as const) {
  for (const mutation of ['delete', 'version'] as const) {
    test(`financial receipt rejects ${kind} ${mutation} after lookup`, async () => {
      const q = db();
      const meta = {
        companyId: company.id,
        personId: person.id,
        createdBy: 'owner',
        createdAt: 1,
        updatedAt: 1,
      };
      const id = `${kind}-${mutation}`;
      let table: typeof hrAdvance | typeof hrPayroll | typeof hrPayment;
      if (kind === 'advance') {
        table = hrAdvance;
        await q.insert(hrAdvance).values({
          ...meta,
          id,
          amountCents: 1000,
          occurredOn: '2026-10-01',
          reason: 'Synthetic',
        });
      } else {
        const payrollId = kind === 'payroll' ? id : `parent-${id}`;
        await q.insert(hrPayroll).values({
          ...meta,
          id: payrollId,
          period: '2026-10',
          grossCents: 1000,
        });
        if (kind === 'payroll') table = hrPayroll;
        else {
          table = hrPayment;
          await q.insert(hrPayment).values({
            ...meta,
            id,
            payrollId,
            kind: 'payroll_payment',
            amountCents: 1000,
            paidOn: '2026-10-01',
            method: 'cash',
          });
        }
      }
      const data = new FormData();
      data.set('personId', person.id);
      data.set('kind', 'payment_receipt');
      data.set('sourceType', kind);
      data.set('sourceId', id);
      data.set(
        'file',
        new File(['%PDF-1.7\nSynthetic\n%%EOF'], 'receipt.pdf', {
          type: 'application/pdf',
        })
      );
      const original = q.batch;
      let intercepted = false;
      q.batch = async function (...args: any[]) {
        q.batch = original;
        intercepted = true;
        if (mutation === 'delete')
          await q.delete(table).where(eq(table.id, id));
        else await q.update(table).set({ version: 2 }).where(eq(table.id, id));
        return original.apply(this, args);
      };
      try {
        await assert.rejects(uploadDocument(ctx, data), sourceChanged);
      } finally {
        q.batch = original;
      }
      assert.equal(intercepted, true);
      assert.equal(
        (await q.select().from(hrDocument).where(eq(hrDocument.sourceId, id)))
          .length,
        0
      );
      assert.deepEqual(await readdir(join(dir, 'data', 'hr-files')), []);
    });
  }
}
