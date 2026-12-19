import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { PayrollSettlementMutationResult } from '../src/config/hr/payroll-settlement';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-payroll-policies-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-policy-test',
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
const d1 = process.env.HR_PAYROLL_POLICIES_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db'),
  { hrPayrollPolicy: table } =
    await import('../src/config/db/hr-payroll-settlement-schema'),
  { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema'),
  { hrMembership, hrAuditLog } =
    await import('../src/config/db/hr-core-schema'),
  {
    policyCommand: command,
    readPolicy,
    listPolicies,
  } = await import('../src/modules/hr/payroll-settlement/policies'),
  { receipt } =
    await import('../src/modules/hr/payroll-settlement/persistence');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
function identity(value: unknown) {
  const result = value as PayrollSettlementMutationResult;
  assert.equal(result.entity, 'policy');
  assert.equal(result.payrollId, null);
  assert.equal(result.reopenedPayrollId, null);
  return { id: result.id, version: result.version };
}
const save = async (
  f: Fixture,
  overrides: Record<string, unknown> = {},
  ctx = f.admin
) =>
  identity(
    await command(ctx, 'policy.save', {
      personId: f.person.id,
      definition: monthlyPayrollPolicy(),
      idempotencyKey: randomUUID(),
      ...overrides,
    })
  );
const publish = async (
  f: Fixture,
  row: { id: string; version: number },
  latestId: string | null = null,
  overrides: Record<string, unknown> = {}
) =>
  identity(
    await command(f.admin, 'policy.publish', {
      id: row.id,
      version: row.version,
      expectedLatestPublishedId: latestId,
      confirmedApplicable: true,
      idempotencyKey: randomUUID(),
      ...overrides,
    })
  );
async function rows(companyId: string) {
  return db().select().from(table).where(eq(table.companyId, companyId));
}
async function facts(companyId: string) {
  return Promise.all([
    db()
      .select()
      .from(hrOperationReceipt)
      .where(eq(hrOperationReceipt.companyId, companyId)),
    db()
      .select()
      .from(hrAuditLog)
      .where(
        and(
          eq(hrAuditLog.companyId, companyId),
          eq(hrAuditLog.entityType, 'payroll')
        )
      ),
  ]);
}

test('PP01 policy test validates structure only and creates no policy, audit or receipt', async () => {
  const f = await quantityFixture(),
    before = await facts(f.company.id);
  assert.deepEqual(
    await command(f.admin, 'policy.test', {
      definition: monthlyPayrollPolicy(),
    }),
    { valid: true, issues: [] }
  );
  const bad = await command(f.admin, 'policy.test', {
    definition: { ...monthlyPayrollPolicy(), timeBasis: 'guess' },
  });
  assert.equal('valid' in bad && bad.valid, false);
  assert.equal((await rows(f.company.id)).length, 0);
  assert.deepEqual(await facts(f.company.id), before);
});

test('PP02 salary policy uses current finance permissions without granting HR or foreman salary access', async () => {
  const f = await quantityFixture(),
    saved = await save(f, {}, f.contexts.finance!);
  assert.equal(
    (await readPolicy(f.contexts.finance!, saved)).personId,
    f.person.id
  );
  for (const role of ['hr', 'worker', 'foreman', 'other']) {
    await assert.rejects(save(f, {}, f.contexts[role]!));
    await assert.rejects(readPolicy(f.contexts[role]!, saved));
    await assert.rejects(listPolicies(f.contexts[role]!, {}));
    await assert.rejects(
      command(f.contexts[role]!, 'policy.test', {
        definition: monthlyPayrollPolicy(),
      })
    );
  }
  const foreign = await quantityFixture();
  await assert.rejects(readPolicy(foreign.admin, saved), /not found/);
  await assert.rejects(save(f, { personId: foreign.person.id }));
  assert.equal(
    (await listPolicies(foreign.admin, { personId: f.person.id })).total,
    0
  );
});

test('PP03 draft saves CAS, keeps the employee chain fixed and validates identity pairs', async () => {
  const f = await quantityFixture(),
    first = await save(f),
    second = await save(f, {
      ...first,
      definition: { ...monthlyPayrollPolicy(), name: 'Second draft' },
    });
  assert.equal(second.id, first.id);
  assert.equal(second.version, 2);
  await assert.rejects(save(f, first), /changed/);
  await assert.rejects(save(f, { ...second, personId: f.other.id }), /changed/);
  await assert.rejects(save(f, { id: first.id }));
  await assert.rejects(save(f, { version: 2 }));
  await assert.rejects(save(f), /current published|existing draft/);
  assert.equal((await rows(f.company.id)).length, 1);
});

test('PP04 publishing requires explicit applicability, latest token, and preserves immutable predecessors', async () => {
  const f = await quantityFixture(),
    first = await save(f);
  await assert.rejects(publish(f, first, null, { confirmedApplicable: false }));
  await assert.rejects(publish(f, first, 'unknown'), /changed/);
  const pub = await publish(f, first),
    frozen = await readPolicy(f.admin, pub),
    old = (await rows(f.company.id))[0];
  const draft = await save(f, {
    ...pub,
    definition: {
      ...monthlyPayrollPolicy(),
      effectiveFrom: '2030-02-15',
      name: 'New salary',
    },
  });
  assert.notEqual(draft.id, pub.id);
  assert.deepEqual(
    (await rows(f.company.id)).find((r: any) => r.id === pub.id),
    old
  );
  assert.equal((await readPolicy(f.admin, draft)).revision, 2);
  assert.equal((await readPolicy(f.admin, draft)).latestPublishedId, pub.id);
  const next = await publish(f, draft, pub.id);
  assert.equal((await readPolicy(f.admin, next)).status, 'published');
  assert.deepEqual(
    (await readPolicy(f.admin, pub)).definition,
    frozen.definition
  );
  await assert.rejects(save(f, pub), /current published/);
});

test('PP05 backdated predecessor and superseded draft publication fail without side effects', async () => {
  const f = await quantityFixture(),
    pub = await publish(f, await save(f));
  const back = await save(f, {
    ...pub,
    definition: { ...monthlyPayrollPolicy(), effectiveFrom: '2029-12-01' },
  });
  await assert.rejects(
    publish(f, back, pub.id),
    /before its published predecessor/
  );
  const second = await save(f, {
      ...pub,
      definition: { ...monthlyPayrollPolicy(), effectiveFrom: '2030-01-15' },
    }),
    next = await publish(f, second, pub.id),
    before = await facts(f.company.id);
  await assert.rejects(publish(f, back, next.id), /changed/);
  assert.deepEqual(await facts(f.company.id), before);
  assert.equal((await readPolicy(f.admin, back)).canPublish, false);
});

test('PP06 exact original requests replay once after later changes and keys cannot cross actors or payloads', async () => {
  const f = await quantityFixture(),
    data = {
      personId: f.person.id,
      definition: monthlyPayrollPolicy(),
      idempotencyKey: randomUUID(),
    },
    saved = (await command(
      f.admin,
      'policy.save',
      data
    )) as PayrollSettlementMutationResult;
  await publish(f, saved);
  const before = await facts(f.company.id);
  assert.deepEqual(await command(f.admin, 'policy.save', data), saved);
  assert.deepEqual(await receipt(f.admin, data.idempotencyKey), saved);
  await assert.rejects(
    command(f.admin, 'policy.save', {
      ...data,
      definition: { ...data.definition, name: 'Different' },
    }),
    /different request/
  );
  await assert.rejects(
    command(f.contexts.finance!, 'policy.save', data),
    /different request/
  );
  await assert.rejects(
    receipt(f.contexts.finance!, data.idempotencyKey),
    /not found/
  );
  assert.deepEqual(await facts(f.company.id), before);
});

test('PP07 same-person first creation race produces one chain and no loser facts', async () => {
  const f = await quantityFixture();
  const results = await Promise.allSettled([save(f), save(f)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await rows(f.company.id)).length, 1);
  const [receipts, audits] = await facts(f.company.id);
  assert.equal(receipts.length, 1);
  assert.equal(audits.length, 1);
});

test('PP08 mutation at the draft write boundary loses CAS and rolls back the original receipt/audit', async () => {
  const f = await quantityFixture(),
    saved = await save(f),
    q = db(),
    original = q.batch;
  let injected = false;
  const requestKey = randomUUID();
  q.batch = async function (steps: any[]) {
    if (
      !injected &&
      steps.some((s) =>
        String(s.toSQL?.().sql ?? '').includes(
          'insert into "hr_operation_receipt"'
        )
      )
    ) {
      injected = true;
      await save(f, {
        ...saved,
        definition: {
          ...monthlyPayrollPolicy(),
          name: 'Concurrent actual edit',
        },
      });
    }
    return original.call(q, steps);
  };
  try {
    await assert.rejects(
      save(f, { ...saved, idempotencyKey: requestKey }),
      /changed|constraint|guard/i
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (await readPolicy(f.admin, saved)).definition.name,
    'Concurrent actual edit'
  );
  const [receipts, audits] = await facts(f.company.id);
  assert.equal(receipts.length, 2);
  assert.equal(audits.length, 2);
  assert.equal(
    receipts.some((r: any) => r.requestKey === requestKey),
    false
  );
});

test('PP09 competing latest publication is rechecked inside the atomic batch', async () => {
  const f = await quantityFixture(),
    first = await publish(f, await save(f)),
    a = await save(f, first),
    b = await save(f, first),
    q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (steps: any[]) {
    if (
      !injected &&
      steps.some((s) =>
        String(s.toSQL?.().sql ?? '').includes(
          'insert into "hr_operation_receipt"'
        )
      )
    ) {
      injected = true;
      await publish(f, b, first.id);
    }
    return original.call(q, steps);
  };
  try {
    await assert.rejects(publish(f, a, first.id), /changed|constraint|guard/i);
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal((await readPolicy(f.admin, a)).status, 'draft');
  assert.equal((await readPolicy(f.admin, b)).status, 'published');
});

test('PP10 revocation at write boundary protects the policy and no original receipt is committed', async () => {
  const f = await quantityFixture(),
    saved = await save(f),
    before = await facts(f.company.id),
    q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (steps: any[]) {
    if (
      !injected &&
      steps.some((s) =>
        String(s.toSQL?.().sql ?? '').includes(
          'insert into "hr_operation_receipt"'
        )
      )
    ) {
      injected = true;
      await q
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, f.admin.membershipId));
    }
    return original.call(q, steps);
  };
  try {
    await assert.rejects(publish(f, saved));
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal((await rows(f.company.id))[0].status, 'draft');
  assert.equal(
    (
      await db()
        .select()
        .from(hrMembership)
        .where(eq(hrMembership.id, f.admin.membershipId))
    )[0].active,
    false
  );
  assert.deepEqual(await facts(f.company.id), before);
});

test('PP11 management lists have exact person/status filters, counts and stable paging', async () => {
  const f = await quantityFixture(),
    first = await publish(f, await save(f)),
    second = await save(f, first);
  await save(f, { personId: f.other.id });
  const a = await listPolicies(f.admin, { personId: f.person.id, pageSize: 1 }),
    b = await listPolicies(f.admin, {
      personId: f.person.id,
      pageSize: 1,
      page: 2,
    });
  assert.equal(a.total, 2);
  assert.equal(a.items.length, 1);
  assert.equal(b.items.length, 1);
  assert.notEqual(a.items[0].id, b.items[0].id);
  assert.ok(
    [...a.items, ...b.items].every(
      (r) =>
        r.latestPublishedId === first.id && r.personName === 'Synthetic worker'
    )
  );
  const drafts = await listPolicies(f.admin, {
    personId: f.person.id,
    status: 'draft',
  });
  assert.equal(drafts.total, 1);
  assert.equal(drafts.items[0].id, second.id);
  assert.equal(
    (await listPolicies(f.admin, { personId: f.other.id })).total,
    1
  );
  await assert.rejects(listPolicies(f.admin, { pageSize: 51 }));
});
