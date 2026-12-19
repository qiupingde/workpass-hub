import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  TimeBatchDetail,
  TimeBatchItem,
  TimeBatchPage,
  TimeBatchUnitInput,
  TimeBatchUnitResult,
} from '../src/config/hr/time-batches';
import type { HrContext } from '../src/config/hr/types';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { checkerFor } from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(
  join(tmpdir(), 'workpass-time-batch-integration-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-batch-integration-test-only',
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
  { env: process.env, stdio: 'pipe' }
);
const d1 = process.env.HR_TIME_BATCH_INTEGRATION_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const measurements: D1Metrics[] = [];
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAssignment, hrPerson, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { getTimeBatches: get, timeBatchCommand: command } =
  await import('../src/modules/hr/time-batches');
const { operationsCommand: operation } =
  await import('../src/modules/hr/operations');
const { leaveCommand } = await import('../src/modules/hr/leave');
const day = '2035-02-02';
const template = {
  startTime: '09:00',
  endTime: '18:00',
  breakMinutes: 60,
  normalMinutes: 480,
  otMinutes: 0,
  remark: 'Synthetic shared template',
};
after(async () => {
  if (process.env.HR_TIME_BATCH_METRICS_PATH)
    await writeFile(
      process.env.HR_TIME_BATCH_METRICS_PATH,
      JSON.stringify(
        {
          provider: d1 ? 'local-workerd-d1' : 'sqlite',
          scope:
            'service binding calls; excludes HTTP authentication and production CPU/latency',
          measurements,
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

async function measured<T>(label: string, callback: () => Promise<T>) {
  if (!meter) return callback();
  const { result, metrics } = await meter.run(label, callback);
  measurements.push(metrics);
  assert.ok(
    metrics.maxBindingsPerStatement <= 100,
    `${label}: binding limit ${metrics.maxBindingsPerStatement}`
  );
  assert.ok(metrics.maxSqlBytes <= 100000, `${label}: SQL byte limit`);
  assert.ok(
    metrics.maxBoundValueBytes <= 2000000,
    `${label}: value byte limit`
  );
  // Leave ten of the documented 50 Free-plan calls for auth and route-level work.
  assert.ok(
    metrics.calls <= 40,
    `${label}: ${metrics.calls} service calls leaves insufficient HTTP headroom`
  );
  return result;
}

async function fixture(count: number) {
  const owner = randomUUID(),
    foremanUser = randomUUID(),
    employeeUser = randomUUID();
  for (const [id, name] of [
    [owner, 'Synthetic HR'],
    [foremanUser, 'Synthetic foreman'],
    [employeeUser, 'Synthetic worker'],
  ])
    await db()
      .insert(user)
      .values({ id, name, email: `${id}@batch-integration.example.test` });
  const company = await createCompany(owner, {
    name: 'Synthetic time batch integration',
  });
  const admin = await getContext(owner, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic batch site',
  });
  // Bulk fixture setup only. Every tested state transition below uses the public services.
  const now = Date.now();
  const people = Array.from({ length: count }, (_, ordinal) => ({
    id: randomUUID(),
    assignmentId: randomUUID(),
    name: `Synthetic worker ${String(ordinal + 1).padStart(4, '0')}`,
  }));
  await db().run(
    sql`insert into hr_person(id,company_id,full_name,personnel_code,status,created_by,created_at,updated_at) select json_extract(value,'$.id'),${company.id},json_extract(value,'$.name'),json_extract(value,'$.name'),'active',${owner},${now},${now} from json_each(${JSON.stringify(people)})`
  );
  await db().run(
    sql`insert into hr_assignment(id,company_id,person_id,site_id,foreman_user_id,start_on,created_at,updated_at) select json_extract(value,'$.assignmentId'),${company.id},json_extract(value,'$.id'),${site.id},${foremanUser},'2030-01-01',${now},${now} from json_each(${JSON.stringify(people)})`
  );
  await coreCommand(admin, 'member.save', {
    email: `${foremanUser}@batch-integration.example.test`,
    role: 'foreman',
  });
  await coreCommand(admin, 'member.save', {
    email: `${employeeUser}@batch-integration.example.test`,
    role: 'employee',
    personId: people[0]!.id,
  });
  return {
    company,
    admin,
    site,
    people,
    foreman: await getContext(foremanUser, company.id),
    employee: await getContext(employeeUser, company.id),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const detail = async (ctx: HrContext, id: string) =>
  (await get(ctx, { view: 'batch', id })) as TimeBatchDetail;
const items = async (ctx: HrContext, id: string, unitId?: string) =>
  (await get(ctx, {
    view: 'items',
    id,
    pageSize: 50,
    unitId,
  })) as TimeBatchPage<TimeBatchItem>;
async function create(
  f: Fixture,
  extra: Record<string, unknown> = {},
  ctx = f.admin
) {
  return (await command(ctx, 'batch.create', {
    siteId: f.site.id,
    date: day,
    selection: { mode: 'all_matching', search: '', excludedPersonIds: [] },
    template,
    idempotencyKey: randomUUID(),
    ...extra,
  })) as { id: string; version: number };
}
async function preview(ctx: HrContext, id: string, label?: string) {
  let b = await detail(ctx, id),
    pages = 0;
  while (!b.previewComplete) {
    await measured(`${label ?? 'preview'}-${++pages}`, () =>
      command(ctx, 'batch.preview', {
        id,
        version: b.version,
        idempotencyKey: randomUUID(),
      })
    );
    b = await detail(ctx, id);
    assert.ok(pages <= 20, 'preview must advance its persisted cursor');
  }
  return { b, pages };
}
async function unitInput(
  ctx: HrContext,
  id: string,
  unitId = 'u1'
): Promise<TimeBatchUnitInput> {
  const b = await detail(ctx, id),
    unit = b.units.find((u) => u.id === unitId)!;
  return {
    id,
    version: b.version,
    unitId,
    unitRevision: unit.revision,
    expectedInputHash: unit.inputHash,
    idempotencyKey: randomUUID(),
  };
}
const times = (f: Fixture) =>
  db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));

test('26-person all-matching capture spans pages and remains fixed when site membership grows', async () => {
  const f = await fixture(26);
  const page1: any = await get(f.foreman, {
    view: 'people',
    siteId: f.site.id,
    date: day,
    pageSize: 25,
    page: 1,
  });
  const page2: any = await get(f.foreman, {
    view: 'people',
    siteId: f.site.id,
    date: day,
    pageSize: 25,
    page: 2,
  });
  assert.equal(page1.items.length, 25);
  assert.equal(page2.items.length, 1);
  const excluded = page1.items[0].id,
    last = page2.items[0].id;
  const b = await create(
    f,
    {
      selection: {
        mode: 'all_matching',
        search: '',
        excludedPersonIds: [excluded],
      },
    },
    f.foreman
  );
  const original = await detail(f.foreman, b.id);
  const newcomer = await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic newcomer',
    status: 'active',
  });
  await coreCommand(f.admin, 'assignment.save', {
    personId: newcomer.id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: day,
  });
  const captured = await items(f.foreman, b.id);
  assert.equal(captured.total, 25);
  assert.ok(captured.items.some((i) => i.personId === last));
  assert.ok(
    captured.items.every((i) => ![excluded, newcomer.id].includes(i.personId!))
  );
  assert.equal(
    (await detail(f.foreman, b.id)).selectionHash,
    original.selectionHash
  );
});

test('the maximum accepted idempotency key remains usable for receipt lookup and exact recovery', async () => {
  const f = await fixture(1),
    idempotencyKey = randomUUID() + 'x'.repeat(84);
  assert.equal(idempotencyKey.length, 120);
  const first = await create(f, { idempotencyKey });
  const receipt: any = await get(f.admin, {
    view: 'receipt',
    requestKey: idempotencyKey,
  });
  assert.equal(receipt.found, true);
  assert.equal(receipt.result.id, first.id);
  assert.equal((await create(f, { idempotencyKey })).id, first.id);
});

test('106-person preview resumes from persisted 50-row pages; blank input never creates zero-hour time', async () => {
  const f = await fixture(106),
    b = await create(f, { template: null });
  await command(f.admin, 'batch.preview', {
    ...b,
    idempotencyKey: randomUUID(),
  });
  let current = await detail(
    await getContext(f.admin.userId, f.company.id),
    b.id
  );
  assert.equal(current.previewProcessed, 50);
  assert.equal(current.previewComplete, false);
  assert.equal(
    current.units.some((u) => u.canSave),
    false
  );
  const resumed = await preview(f.admin, b.id, '106-resume');
  assert.equal(resumed.pages, 2);
  assert.equal(resumed.b.errorCount, 106);
  assert.equal((await times(f)).length, 0);
  await command(f.admin, 'batch.update', {
    id: b.id,
    version: resumed.b.version,
    template,
    idempotencyKey: randomUUID(),
  });
  current = await detail(f.admin, b.id);
  assert.equal(current.previewProcessed, 0);
  const complete = await preview(f.admin, b.id, '106-valid');
  assert.equal(complete.pages, 3);
  assert.equal(complete.b.errorCount, 0);
  assert.equal(complete.b.units.length, 11);
  assert.ok(complete.b.units.every((u) => u.canSave));
});

test('a conflict in unit two preserves unit one and retry receipts; cancellation leaves generated time intact', async () => {
  const f = await fixture(26),
    b = await create(f);
  await preview(f.admin, b.id);
  const firstInput = await unitInput(f.admin, b.id);
  const first = (await command(
    f.admin,
    'unit.save',
    firstInput
  )) as TimeBatchUnitResult;
  assert.equal(first.items.length, 10);
  assert.equal(first.outcome, 'committed');
  const secondItems = await items(f.admin, b.id, 'u2'),
    conflictPerson = secondItems.items.at(-1)!.personId!;
  const existing = await operation(f.admin, 'time.save', {
    ...template,
    personId: conflictPerson,
    siteId: f.site.id,
    date: day,
  });
  const secondInput = await unitInput(f.admin, b.id, 'u2');
  const blocked = (await command(
    f.admin,
    'unit.save',
    secondInput
  )) as TimeBatchUnitResult;
  assert.equal(blocked.outcome, 'blocked');
  assert.equal(blocked.items.length, 0);
  assert.equal((await times(f)).length, 11);
  assert.deepEqual(
    ((await command(f.admin, 'unit.save', firstInput)) as TimeBatchUnitResult)
      .items,
    first.items
  );
  assert.equal(
    ((await command(f.admin, 'unit.save', secondInput)) as TimeBatchUnitResult)
      .outcome,
    'blocked'
  );
  await operation(f.admin, 'time.void', {
    id: existing.id,
    version: 1,
    reason: 'Synthetic external conflict correction',
  });
  // A durable blocked receipt is not silently rewritten after the external conflict changes.
  assert.equal(
    ((await command(f.admin, 'unit.save', secondInput)) as TimeBatchUnitResult)
      .outcome,
    'blocked'
  );
  const second = (await command(
    f.admin,
    'unit.save',
    await unitInput(f.admin, b.id, 'u2')
  )) as TimeBatchUnitResult;
  assert.equal(second.outcome, 'committed');
  assert.equal(second.items.length, 10);
  const latest = await detail(f.admin, b.id);
  await command(f.admin, 'batch.cancel', {
    id: b.id,
    version: latest.version,
    reason: 'Synthetic explicit cancellation',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await detail(f.admin, b.id)).status, 'cancelled');
  assert.equal(
    (await times(f)).filter((t: any) => t.status === 'draft').length,
    20
  );
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.action, 'time.save')
      )
    );
  assert.equal(
    audits.length,
    21,
    'receipt replay must not create duplicate time audit records'
  );
});

test('an excluded slot is frozen once its unit generates time, avoiding an unrecoverable saved/input mixture', async () => {
  const f = await fixture(10),
    b = await create(f),
    initial = await items(f.admin, b.id);
  const excluded = initial.items.at(-1)!;
  await command(f.admin, 'batch.update', {
    id: b.id,
    version: b.version,
    items: [
      { itemId: excluded.itemId, version: excluded.version, excluded: true },
    ],
    idempotencyKey: randomUUID(),
  });
  await preview(f.admin, b.id);
  const saved = (await command(
    f.admin,
    'unit.save',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(saved.items.length, 9);
  const latest = await detail(f.admin, b.id),
    slot = (await items(f.admin, b.id)).items.find(
      (i) => i.itemId === excluded.itemId
    )!;
  assert.equal(slot.excluded, true);
  assert.equal(slot.canEdit, false);
  assert.equal(slot.canExclude, false);
  for (const change of [
    { excluded: false },
    { override: { remark: 'Synthetic late override' } },
  ]) {
    await assert.rejects(
      command(f.admin, 'batch.update', {
        id: b.id,
        version: latest.version,
        items: [{ itemId: slot.itemId, version: slot.version, ...change }],
        idempotencyKey: randomUUID(),
      })
    );
  }
  assert.equal((await detail(f.admin, b.id)).version, latest.version);
  const submitted = (await command(
    f.admin,
    'unit.submit',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(submitted.items.length, 9);
  assert.equal(submitted.outcome, 'committed');
  assert.equal((await times(f)).length, 9);
});

test('approved leave warns during batch input and blocks submission without changing the draft', async () => {
  const f = await fixture(1);
  const leave = await leaveCommand(f.employee, 'submit', {
    leaveType: 'annual',
    startOn: day,
    endOn: day,
    reason: 'Private synthetic leave reason',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.admin, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic review',
  });
  const b = await create(f),
    checked = await preview(f.admin, b.id);
  assert.equal(checked.b.warningCount, 1);
  assert.equal(checked.b.errorCount, 0);
  assert.ok(
    !JSON.stringify(await items(f.admin, b.id)).includes(
      'Private synthetic leave reason'
    )
  );
  const saved = (await command(
    f.admin,
    'unit.save',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  const input = await unitInput(f.admin, b.id);
  await assert.rejects(command(f.admin, 'unit.submit', input), {
    status: 409,
    message: /Approved leave overlaps/,
  });
  const [draft] = await times(f);
  assert.equal(draft.id, saved.items[0].timesheetId);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.version, 1);
});

test('a real conflict inserted after preflight aborts the tenth item and rolls back all ten generated rows and audits', async () => {
  const f = await fixture(10),
    b = await create(f);
  await preview(f.admin, b.id);
  const listed = await items(f.admin, b.id),
    last = listed.items.at(-1)!;
  const input = await unitInput(f.admin, b.id),
    q = db(),
    originalBatch = q.batch;
  let injected = false,
    concurrentId: string | undefined;
  // Deterministic concurrent-writer seam: preflight has completed, but the genuine
  // database batch has not started. Neither SQL execution nor rollback is mocked.
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      const external = await operation(f.admin, 'time.save', {
        ...template,
        personId: last.personId!,
        siteId: f.site.id,
        date: day,
      });
      concurrentId = external.id;
    }
    return originalBatch.call(q, statements);
  };
  let result: TimeBatchUnitResult;
  try {
    result = (await command(
      f.admin,
      'unit.save',
      input
    )) as TimeBatchUnitResult;
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal(result!.outcome, 'blocked');
  assert.ok(
    result!.issues.some(
      (i) => i.itemId === last.itemId && i.code === 'time_overlap'
    )
  );
  const persisted = await times(f);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, concurrentId);
  assert.ok(
    (await items(f.admin, b.id)).items.every(
      (i) => i.target === null && i.status === 'input'
    )
  );
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.action, 'time.save')
      )
    );
  assert.equal(
    audits.length,
    1,
    'the first nine per-person audit writes must also roll back'
  );
  assert.equal(
    ((await command(f.admin, 'unit.save', input)) as TimeBatchUnitResult)
      .outcome,
    'blocked'
  );
  assert.equal((await times(f)).length, 1);
});

test('a changed timesheet blocks its whole submission unit and retries do not duplicate submissions', async () => {
  const f = await fixture(10),
    b = await create(f);
  await preview(f.admin, b.id);
  const saved = (await command(
    f.admin,
    'unit.save',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  const changed = saved.items.at(-1)!;
  const [target] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, changed.timesheetId));
  await operation(f.admin, 'time.save', {
    ...template,
    id: target.id,
    version: target.version,
    personId: target.personId,
    siteId: f.site.id,
    date: day,
    remark: 'Synthetic external edit',
  });
  const blockedInput = await unitInput(f.admin, b.id);
  const blocked = (await command(
    f.admin,
    'unit.submit',
    blockedInput
  )) as TimeBatchUnitResult;
  assert.equal(blocked.outcome, 'blocked');
  assert.ok(
    blocked.issues.some(
      (i) => i.itemId === changed.itemId && i.code === 'target_changed'
    )
  );
  assert.equal(blocked.items.length, 0);
  assert.ok((await times(f)).every((t: any) => t.status === 'draft'));
  assert.deepEqual(
    await command(f.admin, 'unit.submit', blockedInput),
    blocked
  );
  const refreshed = (await command(
    f.admin,
    'unit.refresh',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(refreshed.outcome, 'committed');
  const submitInput = await unitInput(f.admin, b.id);
  const submitted = (await command(
    f.admin,
    'unit.submit',
    submitInput
  )) as TimeBatchUnitResult;
  assert.equal(submitted.outcome, 'committed');
  assert.equal(submitted.items.length, 10);
  assert.deepEqual(await command(f.admin, 'unit.submit', submitInput), {
    ...submitted,
    outcome: 'replayed',
  });
  assert.equal((await times(f)).length, 10);
  assert.ok((await times(f)).every((t: any) => t.status === 'submitted'));
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.action, 'time.submit')
      )
    );
  assert.equal(audits.length, 10);
});

test('a timesheet changed during unit submission rolls back and identifies the changed person', async () => {
  const f = await fixture(10),
    b = await create(f);
  await preview(f.admin, b.id);
  const saved = (await command(
    f.admin,
    'unit.save',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  const changed = saved.items.at(-1)!;
  const [target] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, changed.timesheetId));
  const input = await unitInput(f.admin, b.id),
    q = db(),
    batch = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await operation(f.admin, 'time.save', {
        ...template,
        id: target.id,
        version: target.version,
        personId: target.personId,
        siteId: f.site.id,
        date: day,
        remark: 'Synthetic concurrent edit',
      });
    }
    return batch.call(q, statements);
  };
  try {
    const result = (await command(
      f.admin,
      'unit.submit',
      input
    )) as TimeBatchUnitResult;
    assert.equal(injected, true);
    assert.equal(result.outcome, 'blocked');
    assert.ok(
      result.issues.some(
        (i) => i.itemId === changed.itemId && i.code === 'target_changed'
      )
    );
    assert.ok((await times(f)).every((t: any) => t.status === 'draft'));
    const audits = await db()
      .select()
      .from(hrAuditLog)
      .where(
        and(
          eq(hrAuditLog.companyId, f.company.id),
          eq(hrAuditLog.action, 'time.submit')
        )
      );
    assert.equal(audits.length, 0);
  } finally {
    q.batch = batch;
  }
});

test('revoked HTTP session cannot save a unit or replay its receipt', async () => {
  const f = await fixture(2),
    b = await create(f);
  await preview(f.admin, b.id);
  const input = await unitInput(f.admin, b.id);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/time-batches');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookie() {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return {
      token,
      value: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  }
  function request(value: string) {
    return new Request('http://localhost:3000/api/hr/time-batches', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: value,
      },
      body: JSON.stringify({
        companyId: f.company.id,
        action: 'unit.save',
        data: input,
      }),
    });
  }
  const q = db(),
    batch = q.batch;
  async function revokedCall(c: Awaited<ReturnType<typeof cookie>>) {
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        await q.delete(session).where(eq(session.id, c.token));
      }
      return batch.call(q, statements);
    };
    try {
      const result = await POST({ request: request(c.value) });
      assert.equal(revoked, true);
      assert.notEqual(result.status, 200);
    } finally {
      q.batch = batch;
    }
  }
  await revokedCall(await cookie());
  assert.equal((await times(f)).length, 0);
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, f.company.id),
            eq(hrOperationReceipt.requestKey, input.idempotencyKey)
          )
        )
    ).length,
    0
  );
  const valid = await cookie();
  const response = await POST({ request: request(valid.value) });
  assert.equal(response.status, 200);
  assert.equal((await times(f)).length, 2);
  await revokedCall(await cookie());
  assert.equal((await times(f)).length, 2);
});

test('HTTP reads and receipt replays recheck session and disclosed personnel scope', async () => {
  const f = await fixture(2),
    b = await create(f);
  await preview(f.admin, b.id);
  const input = await unitInput(f.admin, b.id);
  const saved = (await command(
    f.admin,
    'unit.save',
    input
  )) as TimeBatchUnitResult;
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } = await import('../src/routes/api/hr/time-batches');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookie() {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return {
      token,
      value: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  }
  const q = db(),
    batch = q.batch;
  const url = `http://localhost:3000/api/hr/time-batches?companyId=${f.company.id}&view=items&id=${b.id}`;
  const c = await cookie();
  let changed = false;
  q.batch = async function (statements: any[]) {
    if (!changed) {
      changed = true;
      await q.delete(session).where(eq(session.id, c.token));
    }
    return batch.call(q, statements);
  };
  try {
    const response = await GET({
      request: new Request(url, { headers: { cookie: c.value } }),
    });
    assert.equal(changed, true);
    assert.notEqual(response.status, 200);
  } finally {
    q.batch = batch;
  }
  const valid = await cookie();
  const before = await GET({
    request: new Request(url, { headers: { cookie: valid.value } }),
  });
  assert.equal(before.status, 200);
  const personId = (await items(f.admin, b.id)).items.find(
    (i) => i.itemId === saved.items[0].itemId
  )!.personId!;
  async function removeScope() {
    await q
      .update(hrAssignment)
      .set({ endOn: '2035-02-01' })
      .where(
        and(
          eq(hrAssignment.companyId, f.company.id),
          eq(hrAssignment.personId, personId)
        )
      );
  }
  async function restoreScope() {
    await q
      .update(hrAssignment)
      .set({ endOn: null })
      .where(
        and(
          eq(hrAssignment.companyId, f.company.id),
          eq(hrAssignment.personId, personId)
        )
      );
  }
  async function interleave(run: () => Promise<Response>) {
    changed = false;
    q.batch = async function (statements: any[]) {
      if (!changed) {
        changed = true;
        await removeScope();
      }
      return batch.call(q, statements);
    };
    try {
      const response = await run();
      assert.equal(changed, true);
      assert.notEqual(response.status, 200);
    } finally {
      q.batch = batch;
      await restoreScope();
    }
  }
  await interleave(() =>
    GET({ request: new Request(url, { headers: { cookie: valid.value } }) })
  );
  const peopleUrl = `http://localhost:3000/api/hr/time-batches?companyId=${f.company.id}&view=people&siteId=${f.site.id}&date=${day}`;
  await interleave(() =>
    GET({
      request: new Request(peopleUrl, { headers: { cookie: valid.value } }),
    })
  );
  const receiptUrl = `http://localhost:3000/api/hr/time-batches?companyId=${f.company.id}&view=receipt&requestKey=${input.idempotencyKey}`;
  await interleave(() =>
    GET({
      request: new Request(receiptUrl, { headers: { cookie: valid.value } }),
    })
  );
  await interleave(() =>
    POST({
      request: new Request('http://localhost:3000/api/hr/time-batches', {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          cookie: valid.value,
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'unit.save',
          data: input,
        }),
      }),
    })
  );
});

test('approved payroll freezes both manual and bulk time transitions until payroll is explicitly voided', async () => {
  const f = await fixture(2),
    b = await create(f);
  await preview(f.admin, b.id);
  const saved = (await command(
    f.admin,
    'unit.save',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  const id = saved.items[0].timesheetId;
  const [target] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, id));
  const payroll = await operation(f.admin, 'payroll.create', {
    personId: target.personId,
    period: day.slice(0, 7),
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await operation(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic payroll review with no deductions',
  });
  for (const action of ['time.submit', 'time.void'])
    await assert.rejects(
      operation(f.admin, action, {
        id,
        version: 1,
        reason: 'Synthetic frozen change',
      }),
      /Approved payroll protects these employee dates/
    );
  await assert.rejects(
    operation(f.admin, 'time.save', {
      id,
      version: 1,
      personId: target.personId,
      siteId: f.site.id,
      date: day,
      ...template,
    }),
    /Approved payroll protects these employee dates/
  );
  const result = (await command(
    f.admin,
    'unit.submit',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(result.outcome, 'blocked');
  assert.ok(result.issues.some((i) => i.code === 'payroll_frozen'));
  assert.ok((await times(f)).every((t: any) => t.status === 'draft'));
  await operation(f.admin, 'payroll.void', {
    id: payroll.id,
    version: 2,
    reason: 'Synthetic payroll reopened',
  });
  const retry = (await command(
    f.admin,
    'unit.submit',
    await unitInput(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(retry.outcome, 'committed');
  assert.ok((await times(f)).every((t: any) => t.status === 'submitted'));
});

test('assignment revocation redacts persisted inputs and prevents an old successful receipt leaking target IDs', async () => {
  const f = await fixture(2),
    b = await create(f, {}, f.foreman);
  await preview(f.foreman, b.id);
  const input = await unitInput(f.foreman, b.id),
    saved = (await command(
      f.foreman,
      'unit.save',
      input
    )) as TimeBatchUnitResult;
  assert.equal(saved.outcome, 'committed');
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null, version: 2 })
    .where(
      and(
        eq(hrAssignment.companyId, f.company.id),
        eq(hrAssignment.personId, f.people[0].id)
      )
    );
  const list = await items(f.foreman, b.id),
    hidden = list.items.find((i) => !i.available)!;
  assert.ok(hidden);
  for (const field of [
    'personId',
    'personName',
    'personCode',
    'override',
    'effective',
    'target',
  ])
    assert.equal(field in hidden, false, field);
  await assert.rejects(
    get(f.foreman, { view: 'receipt', requestKey: input.idempotencyKey }),
    /outside your current scope/
  );
  await assert.rejects(
    command(f.foreman, 'unit.save', input),
    /outside your current scope/
  );
  assert.equal((await times(f)).length, 2);
});

test('1000-person capture, 20-page preview, ten-person save/submit and 25-batch list respect measured D1 binding budgets', async () => {
  const f = await fixture(1000);
  const b = await measured('1000-create', () => create(f));
  const completed = await preview(f.admin, b.id, '1000-preview');
  assert.equal(completed.pages, 20);
  assert.equal(completed.b.units.length, 100);
  const saveInput = await unitInput(f.admin, b.id);
  const saved = (await measured('10-save', () =>
    command(f.admin, 'unit.save', saveInput)
  )) as TimeBatchUnitResult;
  assert.equal(saved.items.length, 10);
  const submitInput = await unitInput(f.admin, b.id);
  const submitted = (await measured('10-submit', () =>
    command(f.admin, 'unit.submit', submitInput)
  )) as TimeBatchUnitResult;
  assert.equal(submitted.items.length, 10);
  assert.equal(submitted.outcome, 'committed');
  for (let i = 0; i < 24; i++)
    await create(f, {
      selection: { mode: 'explicit', personIds: [f.people[i].id] },
      template: null,
    });
  const list: any = await measured('25-batches-list', () =>
    get(f.admin, { view: 'batches', pageSize: 25 })
  );
  assert.equal(list.total, 25);
  assert.equal(list.items.length, 25);
  assert.equal((await times(f)).length, 10);
  // This is local SQL correctness/call-budget evidence, not production CPU or latency acceptance.
});
