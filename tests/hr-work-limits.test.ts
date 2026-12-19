import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type { HrContext } from '../src/config/hr/types';
import type {
  WorkLimitEvaluation,
  WorkLimitException,
  WorkLimitOperation,
  WorkLimitPolicySpec,
  WorkLimitUsage,
} from '../src/config/hr/work-limits';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-work-limits-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-work-limits-only',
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
const d1 = process.env.HR_WORK_LIMITS_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrAssignment, hrMembership, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrWorkLimitDayRevision, hrWorkLimitException } =
  await import('../src/config/db/hr-work-limit-schema');
const { createCompany, coreCommand, getContext, getWorkspace } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { prepareTimeSave } =
  await import('../src/modules/hr/operations/time-plan');
const { prepareWorkLimitPlan } =
  await import('../src/modules/hr/work-limits/plan');
const { getTimeBatches, timeBatchCommand } =
  await import('../src/modules/hr/time-batches');
const { getWorkLimits: get, workLimitCommand: command } =
  await import('../src/modules/hr/work-limits');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function fixture() {
  const owner = randomUUID(),
    reviewer = randomUUID(),
    foreman = randomUUID(),
    employee = randomUUID(),
    finance = randomUUID();
  for (const id of [owner, reviewer, foreman, employee, finance])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic limit user',
        email: `${id}@example.test`,
      });
  const company = await createCompany(owner, { name: 'Synthetic work limits' }),
    admin = await getContext(owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic worker',
    }),
    site = await coreCommand(admin, 'site.save', { name: 'Synthetic site A' }),
    siteB = await coreCommand(admin, 'site.save', { name: 'Synthetic site B' });
  for (const [id, role, personId] of [
    [reviewer, 'hr', undefined],
    [foreman, 'foreman', undefined],
    [employee, 'employee', person.id],
    [finance, 'finance', undefined],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${id}@example.test`,
      role,
      personId,
      active: true,
    });
  const assignment = await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: foreman,
    startOn: '2030-01-01',
    endOn: '2030-12-31',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: siteB.id,
    foremanUserId: foreman,
    startOn: '2030-01-01',
    endOn: '2030-12-31',
  });
  return {
    company,
    admin,
    person,
    site,
    siteB,
    assignment,
    hr: await getContext(reviewer, company.id),
    foreman: await getContext(foreman, company.id),
    worker: await getContext(employee, company.id),
    finance: await getContext(finance, company.id),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function configure(
  f: Fixture,
  stage: 'save' | 'submit' | 'approve' = 'save',
  maxMinutes = 90,
  mode: 'warn' | 'block' = 'block',
  window: 'day' | 'week' | 'month' = 'day'
) {
  const definition: WorkLimitPolicySpec = {
    enforcementStage: stage,
    weekStartsOn: 1,
    rules: [{ window, metric: 'work_minutes', maxMinutes, mode }],
  };
  const p = (await command(f.admin, 'policy.save', {
    name: 'Explicit synthetic policy',
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  return command(f.admin, 'policy.publish', {
    ...p,
    expectedCurrentId: null,
    idempotencyKey: randomUUID(),
  }) as Promise<{ id: string; version: number }>;
}
function timeData(f: Fixture, extra: Record<string, unknown> = {}) {
  return {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2030-05-06',
    startTime: '09:00',
    endTime: '10:00',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    remark: 'Synthetic',
    ...extra,
  };
}
const save = (ctx: HrContext, data: Record<string, unknown>) =>
  operationsCommand(ctx, 'time.save', {
    ...data,
    idempotencyKey: randomUUID(),
  });
async function exception(f: Fixture, operation: WorkLimitOperation) {
  const saved = (await command(f.foreman, 'evaluation.create', {
    operation,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const evaluation = (await get(f.foreman, {
    view: 'evaluation',
    id: saved.id,
  })) as WorkLimitEvaluation;
  assert.equal(evaluation.sourceCurrent, true);
  assert.equal(evaluation.status, 'blocked');
  const request = (await command(f.foreman, 'exception.request', {
    evaluationId: saved.id,
    reason: 'Synthetic exceptional work',
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await command(f.hr, 'exception.review', {
    ...request,
    decision: 'approved',
    reason: 'Synthetic approval',
    idempotencyKey: randomUUID(),
  });
  const approved = (await get(f.foreman, {
    view: 'exception',
    id: request.id,
  })) as WorkLimitException;
  assert.equal(approved.canExecute, true);
  assert.ok(approved.authorization);
  return approved;
}
test('WL01 unconfigured remains explicit; save limits aggregate across sites and rollback rejected writes', async () => {
  const f = await fixture();
  assert.equal(
    ((await get(f.worker, { view: 'configuration' })) as { status: string })
      .status,
    'not_configured'
  );
  await configure(f);
  await save(f.foreman, timeData(f));
  await assert.rejects(
    save(
      f.foreman,
      timeData(f, { siteId: f.siteB.id, startTime: '10:00', endTime: '11:00' })
    ),
    /work limits/
  );
  const rows = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.equal(rows.length, 1);
  const revisions = await db()
    .select()
    .from(hrWorkLimitDayRevision)
    .where(eq(hrWorkLimitDayRevision.companyId, f.company.id));
  assert.equal(revisions[0].revision, 1);
});
test('WL02 submit stage reserves once; approval has zero delta; reject releases occupation', async () => {
  const f = await fixture();
  await configure(f, 'submit', 60);
  const a = await save(f.foreman, timeData(f)),
    b = await save(
      f.foreman,
      timeData(f, { siteId: f.siteB.id, startTime: '10:00', endTime: '11:00' })
    );
  await operationsCommand(f.foreman, 'time.submit', {
    id: a.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    operationsCommand(f.foreman, 'time.submit', {
      id: b.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /work limits/
  );
  await operationsCommand(f.admin, 'time.reject', {
    id: a.id,
    version: 2,
    reason: 'Synthetic return',
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(f.foreman, 'time.submit', {
    id: b.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(f.admin, 'time.approve', {
    id: b.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  const [row] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, b.id));
  assert.equal(row.status, 'approved');
});
test('WL03 approval stage counts approved only; reductions stay allowed under a new stricter policy', async () => {
  const f = await fixture();
  await configure(f, 'approve', 60);
  const a = await save(f.foreman, timeData(f)),
    b = await save(
      f.foreman,
      timeData(f, { siteId: f.siteB.id, startTime: '10:00', endTime: '11:00' })
    );
  for (const t of [a, b])
    await operationsCommand(f.foreman, 'time.submit', {
      id: t.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
  await operationsCommand(f.admin, 'time.approve', {
    id: a.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    operationsCommand(f.admin, 'time.approve', {
      id: b.id,
      version: 2,
      idempotencyKey: randomUUID(),
    }),
    /work limits/
  );
  await operationsCommand(f.admin, 'time.void', {
    id: a.id,
    version: 3,
    reason: 'Synthetic correction',
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(f.admin, 'time.approve', {
    id: b.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
});
test('WL04 new save without ID gets a fixed exception target, another reviewer, one consumption and exact replay', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const x = await exception(f, { action: 'time.save', data: timeData(f) });
  assert.equal(x.evaluation.operation.data.id, undefined);
  const raw = {
    ...x.evaluation.operation.data,
    workLimitAuthorization: x.authorization,
    idempotencyKey: randomUUID(),
  };
  const a = await operationsCommand(f.foreman, 'time.save', raw),
    b = await operationsCommand(f.foreman, 'time.save', raw);
  assert.deepEqual(a, b);
  assert.equal(a.id, x.evaluation.targets[0].timesheetId);
  const [stored] = await db()
    .select()
    .from(hrWorkLimitException)
    .where(eq(hrWorkLimitException.id, x.id));
  assert.equal(stored.status, 'consumed');
  assert.equal(stored.consumedRequestKey, raw.idempotencyKey);
  await assert.rejects(
    operationsCommand(f.foreman, 'time.save', {
      ...raw,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
});
test('WL05 self review is forbidden both for requester and target-bound reviewer', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const ev = (await command(f.admin, 'evaluation.create', {
    operation: { action: 'time.save', data: timeData(f) },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const request = (await command(f.admin, 'exception.request', {
    evaluationId: ev.id,
    reason: 'Test',
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await assert.rejects(
    command(f.admin, 'exception.review', {
      ...request,
      decision: 'approved',
      reason: 'Self',
      idempotencyKey: randomUUID(),
    }),
    /own/
  );
  await coreCommand(f.admin, 'member.save', {
    id: f.worker.membershipId,
    version: 1,
    email: `${f.worker.userId}@example.test`,
    role: 'employee',
    personId: null,
    active: false,
  });
  await coreCommand(f.admin, 'member.save', {
    id: f.hr.membershipId,
    version: 1,
    email: `${f.hr.userId}@example.test`,
    role: 'hr',
    personId: f.person.id,
    active: true,
  });
  const rebound = await getContext(f.hr.userId, f.company.id);
  await assert.rejects(
    command(rebound, 'exception.review', {
      ...request,
      decision: 'approved',
      reason: 'Own worker',
      idempotencyKey: randomUUID(),
    }),
    /own/
  );
});
test('WL13 authorized original save payload can omit optional defaults without changing the intent hash', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const data = {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2030-05-06',
    normalMinutes: 60,
    otMinutes: 0,
  };
  const x = await exception(f, { action: 'time.save', data });
  const saved = await operationsCommand(f.foreman, 'time.save', {
    ...data,
    workLimitAuthorization: x.authorization,
    idempotencyKey: randomUUID(),
  });
  assert.equal(saved.id, x.evaluation.targets[0].timesheetId);
});
test('WL14 approval and cancellation racing on one pending exception cannot both commit', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const e = (await command(f.foreman, 'evaluation.create', {
    operation: { action: 'time.save', data: timeData(f) },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const x = (await command(f.foreman, 'exception.request', {
    evaluationId: e.id,
    reason: 'Synthetic request',
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  const results = await Promise.allSettled([
    command(f.hr, 'exception.review', {
      ...x,
      decision: 'approved',
      reason: 'Approve',
      idempotencyKey: randomUUID(),
    }),
    command(f.foreman, 'exception.cancel', {
      ...x,
      reason: 'Cancel',
      idempotencyKey: randomUUID(),
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const [row] = await db()
    .select()
    .from(hrWorkLimitException)
    .where(eq(hrWorkLimitException.id, x.id));
  assert.equal(row.version, 2);
  assert.ok(['approved', 'cancelled'].includes(row.status));
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.companyId, f.company.id))
    ).length,
    0
  );
});
test('WL15 new stricter policy permits reductions; unchanged work total cannot conceal increased overtime', async () => {
  const f = await fixture(),
    t = await save(f.foreman, timeData(f));
  const p = (await command(f.admin, 'policy.save', {
    name: 'Explicit two zero limits',
    definition: {
      enforcementStage: 'save',
      weekStartsOn: 1,
      rules: [
        { window: 'day', metric: 'work_minutes', maxMinutes: 0, mode: 'block' },
        {
          window: 'day',
          metric: 'overtime_minutes',
          maxMinutes: 0,
          mode: 'block',
        },
      ],
    },
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await command(f.admin, 'policy.publish', {
    ...p,
    expectedCurrentId: null,
    idempotencyKey: randomUUID(),
  });
  await save(
    f.foreman,
    timeData(f, { id: t.id, version: 1, endTime: '09:30', normalMinutes: 30 })
  );
  await assert.rejects(
    save(
      f.foreman,
      timeData(f, {
        id: t.id,
        version: 2,
        endTime: '09:30',
        normalMinutes: 0,
        otMinutes: 30,
      })
    ),
    /work limits/
  );
  const [row] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, t.id));
  assert.equal(row.normalMinutes, 30);
  assert.equal(row.otMinutes, 0);
  assert.equal(row.version, 2);
});
test('WL16 one whole atomic unit evaluates net deltas after every change rather than blocking its temporary intermediate total', async () => {
  const f = await fixture();
  const a = await save(f.foreman, timeData(f)),
    b = await save(
      f.foreman,
      timeData(f, {
        siteId: f.siteB.id,
        startTime: '10:00',
        endTime: '10:30',
        normalMinutes: 30,
      })
    );
  await configure(f, 'save', 90);
  const pa = await prepareTimeSave(
      f.foreman,
      timeData(f, { id: a.id, version: 1, endTime: '09:30', normalMinutes: 30 })
    ),
    pb = await prepareTimeSave(
      f.foreman,
      timeData(f, {
        id: b.id,
        version: 1,
        siteId: f.siteB.id,
        startTime: '10:00',
        endTime: '11:00',
        normalMinutes: 60,
      })
    );
  const l = await prepareWorkLimitPlan(f.foreman, {
    operation: {
      action: 'batch.unit.save',
      data: { syntheticWholeUnit: true },
    },
    changes: [pa.limitChange, pb.limitChange],
  });
  assert.equal(l.preview.assessments[0].deltaMinutes, 0);
  await atomic((q) => [
    ...l.before(q),
    ...pb.build(q),
    ...pa.build(q),
    ...l.after(q),
  ]);
  const rows: Array<{ normalMinutes: number }> = await db()
    .select({ normalMinutes: hrTimesheet.normalMinutes })
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.equal(
    rows.reduce((s, r) => s + r.normalMinutes, 0),
    90
  );
});
test('WL17 a policy published after preparation blocks the old no-policy plan and leaves no source revision', async () => {
  const f = await fixture(),
    p = await prepareTimeSave(f.foreman, timeData(f)),
    l = await prepareWorkLimitPlan(f.foreman, {
      operation: { action: 'time.save', data: p.data },
      changes: [p.limitChange],
    });
  await configure(f, 'save', 0);
  await assert.rejects(
    atomic((q) => [...l.before(q), ...p.build(q), ...l.after(q)]),
    /changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrWorkLimitDayRevision)
        .where(eq(hrWorkLimitDayRevision.companyId, f.company.id))
    ).length,
    0
  );
});
test('WL18 paginated history is a safe summary; no cached source freshness, private reasons or execution tokens', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const x = await exception(f, { action: 'time.save', data: timeData(f) });
  const es = (await get(f.foreman, {
    view: 'evaluations',
    page: 1,
    pageSize: 1,
  })) as { total: number; items: Array<Record<string, unknown>> };
  const xs = (await get(f.foreman, {
    view: 'exceptions',
    page: 1,
    pageSize: 1,
  })) as { total: number; items: Array<Record<string, unknown>> };
  assert.equal(es.total, 1);
  assert.equal(xs.total, 1);
  for (const row of [es.items[0], xs.items[0]]) {
    assert.equal(row.sourceCurrent, null);
    assert.equal('operation' in row, false);
    assert.equal('reason' in row, false);
    assert.equal('authorization' in row, false);
    assert.equal('canExecute' in row, false);
  }
  assert.equal(
    (
      (await get(f.foreman, {
        view: 'exception',
        id: x.id,
      })) as WorkLimitException
    ).canExecute,
    true
  );
});
test('WL06 unrelated day preserves exception; same-day change and changing it back invalidate source', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const x = await exception(f, { action: 'time.save', data: timeData(f) });
  const zero = await save(
    f.foreman,
    timeData(f, {
      date: '2030-05-07',
      normalMinutes: 0,
      startTime: null,
      endTime: null,
    })
  );
  assert.equal(
    (
      (await get(f.foreman, {
        view: 'exception',
        id: x.id,
      })) as WorkLimitException
    ).sourceCurrent,
    true
  );
  const same = await save(
    f.foreman,
    timeData(f, {
      siteId: f.siteB.id,
      normalMinutes: 0,
      startTime: null,
      endTime: null,
    })
  );
  await operationsCommand(f.foreman, 'time.void', {
    id: same.id,
    version: 1,
    reason: 'Remove zero input',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (
      (await get(f.foreman, {
        view: 'exception',
        id: x.id,
      })) as WorkLimitException
    ).sourceCurrent,
    false
  );
  assert.ok(zero.id);
});
test('WL07 two prepared inserts cannot cross a shared cap; legal concurrent writes increment daily revision without loss', async () => {
  const f = await fixture();
  await configure(f, 'save', 90);
  const prepare = async (extra: Record<string, unknown>) => {
    const p = await prepareTimeSave(f.foreman, timeData(f, extra));
    const l = await prepareWorkLimitPlan(f.foreman, {
      operation: { action: 'time.save', data: p.data },
      changes: [p.limitChange],
    });
    return () => atomic((q) => [...l.before(q), ...p.build(q), ...l.after(q)]);
  };
  const a = await prepare({}),
    b = await prepare({
      siteId: f.siteB.id,
      startTime: '10:00',
      endTime: '11:00',
    });
  const out = await Promise.allSettled([a(), b()]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1);
  const g = await fixture();
  const pa = await prepareTimeSave(g.foreman, timeData(g)),
    pb = await prepareTimeSave(
      g.foreman,
      timeData(g, { siteId: g.siteB.id, startTime: '10:00', endTime: '11:00' })
    );
  const la = await prepareWorkLimitPlan(g.foreman, {
      operation: { action: 'time.save', data: pa.data },
      changes: [pa.limitChange],
    }),
    lb = await prepareWorkLimitPlan(g.foreman, {
      operation: { action: 'time.save', data: pb.data },
      changes: [pb.limitChange],
    });
  await Promise.all([
    atomic((q) => [...la.before(q), ...pa.build(q), ...la.after(q)]),
    atomic((q) => [...lb.before(q), ...pb.build(q), ...lb.after(q)]),
  ]);
  const [rev] = await db()
    .select()
    .from(hrWorkLimitDayRevision)
    .where(eq(hrWorkLimitDayRevision.companyId, g.company.id));
  assert.equal(rev.revision, 2);
});
test('WL08 warn success and replay return transaction-time safe aggregates, not later totals', async () => {
  const f = await fixture();
  await configure(f, 'save', 0, 'warn');
  const raw = { ...timeData(f), idempotencyKey: randomUUID() },
    a = (await operationsCommand(f.foreman, 'time.save', raw)) as {
      id: string;
      workLimitWarnings: Array<{
        previousMinutes: number;
        proposedMinutes: number;
      }>;
    };
  assert.equal(a.workLimitWarnings[0].previousMinutes, 0);
  assert.equal(a.workLimitWarnings[0].proposedMinutes, 60);
  await save(
    f.foreman,
    timeData(f, { siteId: f.siteB.id, startTime: '10:00', endTime: '11:00' })
  );
  assert.deepEqual(await operationsCommand(f.foreman, 'time.save', raw), a);
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, raw.idempotencyKey));
  assert.deepEqual(JSON.parse(receipt.resultJson), a);
});
test('WL09 employee usage is exact and safe; cross company and withdrawn scope cannot read evaluation or receipt', async () => {
  const f = await fixture();
  await configure(f, 'save', 0, 'warn');
  const t = await save(f.foreman, timeData(f));
  const usage = (await get(f.worker, {
    view: 'usage',
    timesheetId: t.id,
  })) as WorkLimitUsage;
  assert.equal(usage.windows[0].currentMinutes, 60);
  assert.equal('sourceIds' in usage.windows[0], false);
  const other = await fixture();
  await assert.rejects(
    get(other.admin, { view: 'usage', timesheetId: t.id }),
    /not found/
  );
  const requestKey = randomUUID(),
    e = (await command(f.foreman, 'evaluation.create', {
      operation: {
        action: 'time.save',
        data: timeData(f, { date: '2030-05-08' }),
      },
      idempotencyKey: requestKey,
    })) as { id: string };
  await db()
    .delete(hrAssignment)
    .where(
      and(
        eq(hrAssignment.companyId, f.company.id),
        eq(hrAssignment.siteId, f.site.id)
      )
    );
  await assert.rejects(
    get(f.foreman, { view: 'evaluation', id: e.id }),
    /not found/
  );
  await assert.rejects(
    get(f.foreman, { view: 'receipt', requestKey }),
    /not found/
  );
});
test('WL10 exception privacy stays out of finance audit and replay payload conflicts cannot mutate history', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const operation: WorkLimitOperation = {
      action: 'time.save',
      data: timeData(f),
    },
    requestKey = randomUUID();
  const e = (await command(f.foreman, 'evaluation.create', {
    operation,
    idempotencyKey: requestKey,
  })) as { id: string };
  assert.deepEqual(
    await command(f.foreman, 'evaluation.create', {
      operation,
      idempotencyKey: requestKey,
    }),
    { id: e.id, version: 1 }
  );
  await assert.rejects(
    command(f.foreman, 'evaluation.create', {
      operation: {
        ...operation,
        data: { ...operation.data, remark: 'Different' },
      },
      idempotencyKey: requestKey,
    }),
    /different request/
  );
  await assert.rejects(
    get(f.finance, { view: 'evaluation', id: e.id }),
    /not found/
  );
  const workspace = await getWorkspace(f.finance);
  assert.equal(
    workspace.auditLogs.some(
      (r: { sensitivity: string }) => r.sensitivity === 'work_limit'
    ),
    false
  );
});
test('WL11 revoked approver loses executable authorization while unchanged sources remain historically readable', async () => {
  const f = await fixture();
  await configure(f, 'save', 0);
  const x = await exception(f, { action: 'time.save', data: timeData(f) });
  await coreCommand(f.admin, 'member.save', {
    id: f.hr.membershipId,
    version: 1,
    email: `${f.hr.userId}@example.test`,
    role: 'hr',
    active: false,
  });
  const now = (await get(f.foreman, {
    view: 'exception',
    id: x.id,
  })) as WorkLimitException;
  assert.equal(now.sourceCurrent, true);
  assert.equal(now.canExecute, false);
  assert.equal(now.authorization, null);
  await assert.rejects(
    operationsCommand(f.foreman, 'time.save', {
      ...x.evaluation.operation.data,
      workLimitAuthorization: x.authorization,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const [record] = await db()
    .select()
    .from(hrWorkLimitException)
    .where(eq(hrWorkLimitException.id, x.id));
  assert.equal(record.status, 'approved');
});
test('WL12 a blocked tenth batch item rolls back the other nine; one exception consumes the complete unit', async () => {
  const f = await fixture();
  await configure(f, 'save', 90);
  const people = [f.person.id];
  for (let i = 1; i < 10; i++) {
    const p = await coreCommand(f.admin, 'person.save', {
      fullName: `Synthetic batch worker ${i}`,
    });
    people.push(p.id);
    await coreCommand(f.admin, 'assignment.save', {
      personId: p.id,
      siteId: f.site.id,
      foremanUserId: f.foreman.userId,
      startOn: '2030-01-01',
      endOn: '2030-12-31',
    });
  }
  const batch = await timeBatchCommand(f.foreman, 'batch.create', {
    siteId: f.site.id,
    date: '2030-05-06',
    selection: { mode: 'explicit', personIds: people },
    template: {
      startTime: '09:00',
      endTime: '10:00',
      normalMinutes: 60,
      otMinutes: 0,
      breakMinutes: 0,
      remark: 'Synthetic batch',
    },
    idempotencyKey: randomUUID(),
  });
  const listed = (await getTimeBatches(f.foreman, {
    view: 'items',
    id: batch.id,
    page: 1,
    pageSize: 20,
  })) as { items: Array<{ itemId: string; id?: string; version: number }> };
  const last = listed.items[9];
  let updated = await timeBatchCommand(f.foreman, 'batch.update', {
    id: batch.id,
    version: 1,
    items: [
      {
        itemId: last.itemId ?? last.id,
        version: last.version,
        override: { endTime: '11:00', normalMinutes: 120 },
      },
    ],
    idempotencyKey: randomUUID(),
  });
  updated = await timeBatchCommand(f.foreman, 'batch.preview', {
    id: batch.id,
    version: updated.version,
    idempotencyKey: randomUUID(),
  });
  type Detail = {
    id: string;
    version: number;
    inputRevision: number;
    units: Array<{ id: string; revision: number; inputHash: string }>;
  };
  const unitData = (b: Detail) => ({
    id: b.id,
    version: b.version,
    unitId: b.units[0].id,
    unitRevision: b.units[0].revision,
    expectedInputHash: b.units[0].inputHash,
  });
  let detail = (await getTimeBatches(f.foreman, {
    view: 'batch',
    id: batch.id,
  })) as Detail;
  const blocked = (await timeBatchCommand(f.foreman, 'unit.save', {
    ...unitData(detail),
    idempotencyKey: randomUUID(),
  })) as { outcome: string; issues: Array<{ code: string }> };
  assert.equal(blocked.outcome, 'blocked');
  assert.ok(blocked.issues.every((i) => i.code === 'work_limit_exceeded'));
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.companyId, f.company.id))
    ).length,
    0
  );
  detail = (await getTimeBatches(f.foreman, {
    view: 'batch',
    id: batch.id,
  })) as Detail;
  const x = await exception(f, {
    action: 'batch.unit.save',
    data: unitData(detail),
  });
  const raw = {
    ...x.evaluation.operation.data,
    workLimitAuthorization: x.authorization,
    idempotencyKey: randomUUID(),
  };
  const saved = (await timeBatchCommand(f.foreman, 'unit.save', raw)) as {
    outcome: string;
    items: unknown[];
  };
  assert.equal(saved.outcome, 'committed');
  assert.equal(saved.items.length, 10);
  const replay = (await timeBatchCommand(f.foreman, 'unit.save', raw)) as {
    outcome: string;
    items: unknown[];
  };
  assert.equal(replay.outcome, 'replayed');
  assert.deepEqual(replay.items, saved.items);
});
