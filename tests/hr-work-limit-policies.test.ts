import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { WorkLimitPolicySpec } from '../src/config/hr/work-limits';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-limit-policies-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-limit-policy-test-only',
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
const d1 = process.env.HR_WORK_LIMIT_POLICIES_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrWorkLimitPolicy: policies } =
  await import('../src/config/db/hr-work-limit-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const { workLimitPolicyCommand: command, listWorkLimitPolicies: list } =
  await import('../src/modules/hr/work-limits/policies');

after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
const definition: WorkLimitPolicySpec = {
  enforcementStage: 'submit',
  weekStartsOn: 1,
  rules: [
    { window: 'week', metric: 'work_minutes', maxMinutes: 2400, mode: 'block' },
  ],
};
async function fixture() {
  const owner = randomUUID(),
    member = randomUUID();
  for (const id of [owner, member])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic policy user',
        email: `${id}@example.test`,
      });
  const company = await createCompany(owner, {
      name: 'Synthetic work-limit policy company',
    }),
    admin = await getContext(owner, company.id);
  await coreCommand(admin, 'member.save', {
    email: `${member}@example.test`,
    role: 'hr',
    active: true,
  });
  return { company, admin, member, hr: await getContext(member, company.id) };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const save = (f: Fixture, extra: Record<string, unknown> = {}) =>
  command(f.admin, 'policy.save', {
    name: 'Explicit test limit',
    definition,
    idempotencyKey: randomUUID(),
    ...extra,
  });
const publish = (
  f: Fixture,
  p: { id: string; version: number },
  expectedCurrentId: string | null = null
) =>
  command(f.admin, 'policy.publish', {
    ...p,
    expectedCurrentId,
    idempotencyKey: randomUUID(),
  });
async function stored(
  f: Fixture
): Promise<Array<typeof policies.$inferSelect>> {
  return db()
    .select()
    .from(policies)
    .where(eq(policies.companyId, f.company.id));
}

test('draft edits and published copies preserve immutable published definitions with one current version', async () => {
  const f = await fixture(),
    p = await save(f),
    edited = await save(f, { ...p, name: 'Edited draft' });
  assert.equal(edited.id, p.id);
  assert.equal(edited.version, 2);
  const first = await publish(f, edited),
    before = (await stored(f)).find((r) => r.id === first.id)!;
  assert.equal(before.status, 'published');
  assert.equal(before.isCurrent, 1);
  const copied = await save(f, {
    ...first,
    name: 'Second policy',
    definition: { ...definition, enforcementStage: 'approve' },
  });
  assert.notEqual(copied.id, first.id);
  const currentBeforeSecond = (await stored(f)).find((r) => r.isCurrent === 1)!;
  assert.equal(currentBeforeSecond.id, first.id);
  await publish(f, copied, first.id);
  const rows = await stored(f),
    old = rows.find((r) => r.id === first.id)!;
  assert.equal(rows.filter((r) => r.isCurrent === 1).length, 1);
  assert.equal(rows.find((r) => r.isCurrent === 1)!.id, copied.id);
  assert.equal(old.definitionJson, before.definitionJson);
  assert.equal(old.name, before.name);
  assert.equal(old.publishedAt, before.publishedAt);
  assert.equal(old.publishedBy, before.publishedBy);
  assert.equal(old.isCurrent, 0);
  assert.equal(old.status, 'published');
  assert.deepEqual(rows.map((r) => r.revision).sort(), [1, 2]);
});

test('publish validates both the draft version and the explicit current policy, without partial retirement', async () => {
  const f = await fixture(),
    first = await publish(f, await save(f)),
    second = await save(f);
  for (const bad of [
    { ...second, expectedCurrentId: null },
    { ...second, version: second.version + 1, expectedCurrentId: first.id },
  ])
    await assert.rejects(
      command(f.admin, 'policy.publish', {
        ...bad,
        idempotencyKey: randomUUID(),
      }),
      /changed/
    );
  const rows = await stored(f);
  assert.equal(rows.find((r) => r.id === first.id)?.isCurrent, 1);
  assert.equal(rows.find((r) => r.id === second.id)?.status, 'draft');
  assert.equal(rows.find((r) => r.id === second.id)?.version, 1);
});

test('competing publications with the same expected current policy cannot both win', async () => {
  const f = await fixture(),
    first = await publish(f, await save(f)),
    a = await save(f),
    b = await save(f),
    outcomes = await Promise.allSettled([
      publish(f, a, first.id),
      publish(f, b, first.id),
    ]);
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((r) => r.status === 'rejected').length, 1);
  const rows = await stored(f);
  assert.equal(rows.filter((r) => r.isCurrent).length, 1);
  assert.equal(rows.filter((r) => r.status === 'draft').length, 1);
  assert.equal(rows.find((r) => r.id === first.id)?.isCurrent, 0);
  assert.equal(rows.find((r) => r.id === first.id)?.version, first.version + 1);
});

test('deactivation needs a reason and current version, retains history and is exactly idempotent', async () => {
  const f = await fixture(),
    p = await publish(f, await save(f)),
    original = (await stored(f))[0];
  await assert.rejects(
    command(f.admin, 'policy.deactivate', {
      ...p,
      reason: ' ',
      idempotencyKey: randomUUID(),
    })
  );
  const data = {
      ...p,
      reason: 'Company explicitly suspends this test policy',
      idempotencyKey: randomUUID(),
    },
    result = await command(f.admin, 'policy.deactivate', data);
  assert.deepEqual(await command(f.admin, 'policy.deactivate', data), result);
  await assert.rejects(
    command(f.admin, 'policy.deactivate', {
      ...data,
      reason: 'Changed reason under the same key',
    })
  );
  const rows = await stored(f);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].isCurrent, 0);
  assert.equal(rows[0].definitionJson, original.definitionJson);
  assert.equal(rows[0].status, 'published');
  assert.equal(rows[0].version, p.version + 1);
  const receipts = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, f.company.id),
        eq(hrOperationReceipt.requestKey, data.idempotencyKey)
      )
    );
  assert.equal(receipts.length, 1);
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.action, 'work_limit.policy.deactivate')
      )
    );
  assert.equal(logs.length, 1);
  assert.equal(logs[0].reason, data.reason);
  assert.equal(logs[0].sensitivity, 'work_limit');
});

test('policy IDs, writes, lists and prior receipts remain company and current-permission scoped', async () => {
  const f = await fixture(),
    foreign = await fixture(),
    p = await save(f),
    data = {
      name: 'HR authored policy',
      definition,
      idempotencyKey: randomUUID(),
    },
    made = await command(f.hr, 'policy.save', data);
  await assert.rejects(
    command(foreign.admin, 'policy.save', {
      ...p,
      ...data,
      idempotencyKey: randomUUID(),
    }),
    /not found/
  );
  assert.equal((await list(foreign.admin, {})).total, 0);
  await coreCommand(f.admin, 'member.save', {
    email: `${f.member}@example.test`,
    role: 'finance',
    active: true,
    version: 1,
  });
  await assert.rejects(command(f.hr, 'policy.save', data));
  await assert.rejects(list(f.hr, {}));
  const finance = await getContext(f.member, f.company.id);
  await assert.rejects(command(finance, 'policy.save', data));
  await assert.rejects(list(finance, {}));
  assert.ok((await stored(f)).some((r) => r.id === made.id));
});

test('invalid rules, spoofed state and partial identity inputs fail before writing', async () => {
  const f = await fixture();
  for (const extra of [
    { status: 'published' },
    { isCurrent: 1 },
    { id: randomUUID() },
    { version: 1 },
    { definition: { ...definition, rules: [] } },
    { definition: { ...definition, weekStartsOn: 7 } },
    {
      definition: {
        ...definition,
        rules: [definition.rules[0], definition.rules[0]],
      },
    },
    {
      definition: {
        ...definition,
        rules: [{ ...definition.rules[0], maxMinutes: -1 }],
      },
    },
  ])
    await assert.rejects(save(f, extra));
  assert.deepEqual(await stored(f), []);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.companyId, f.company.id))
    ).length,
    0
  );
});

test('version history is paginated in stable revision order and never mutates on read', async () => {
  const f = await fixture();
  for (let i = 0; i < 5; i++) await save(f, { name: `Policy draft ${i + 1}` });
  const before = await stored(f),
    a = await list(f.admin, { page: 1, pageSize: 2 }),
    b = await list(f.admin, { page: 2, pageSize: 2 }),
    c = await list(f.admin, { page: 3, pageSize: 2 });
  assert.equal(a.total, 5);
  assert.deepEqual(
    [...a.items, ...b.items, ...c.items].map((r) => r.revision),
    [5, 4, 3, 2, 1]
  );
  assert.deepEqual(await stored(f), before);
  await assert.rejects(list(f.admin, { pageSize: 51 }));
});
