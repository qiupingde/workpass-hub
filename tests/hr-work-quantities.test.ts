import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  WorkQuantityMutationResult,
  WorkQuantityStatement,
} from '../src/config/hr/work-quantities';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  adjustmentDefinition,
  allowanceDefinition,
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-quantities-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-work-quantity-tests',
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
const d1 = process.env.HR_WORK_QUANTITIES_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db'),
  {
    hrWorkQuantityStatement: statements,
    hrWorkQuantityClaim: claims,
    hrWorkAllowancePolicy: policies,
  } = await import('../src/config/db/hr-work-quantity-schema'),
  { hrAssignment, hrAuditLog, hrMembership } =
    await import('../src/config/db/hr-core-schema'),
  { hrOperationReceipt, hrTimesheet } =
    await import('../src/config/db/hr-operations-schema');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
const saved = (v: unknown) => v as WorkQuantityMutationResult;
const detail = async (
  f: Awaited<ReturnType<typeof quantityFixture>>,
  id: string,
  ctx = f.admin
) => (await f.get(ctx, { view: 'statement', id })) as WorkQuantityStatement;
const actualDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(Date.now() - 10 * 86400000);

test('BE01 unconfigured is explicit; policy.test is manager-only and never persists empty or matching examples', async () => {
  const f = await quantityFixture();
  await f.time();
  assert.equal((await f.preview()).status, 'not_configured');
  const before = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.companyId, f.company.id));
  assert.equal(
    (
      (await f.command(f.admin, 'policy.test', {
        kind: 'allowance',
        definition: allowanceDefinition(),
      })) as any
    ).valid,
    true
  );
  assert.equal(
    (
      (await f.command(f.admin, 'policy.test', {
        kind: 'allowance',
        definition: { ...allowanceDefinition(), examples: [] },
      })) as any
    ).valid,
    false
  );
  assert.deepEqual(
    await db()
      .select()
      .from(hrOperationReceipt)
      .where(eq(hrOperationReceipt.companyId, f.company.id)),
    before
  );
  await assert.rejects(
    f.command(f.contexts.worker!, 'policy.test', {
      kind: 'allowance',
      definition: allowanceDefinition(),
    })
  );
});
test('BE02 publication enforces formula/applicability, immutable chain/code and monotonic effective dates', async () => {
  const f = await quantityFixture(),
    bad = {
      ...allowanceDefinition(),
      examples: [
        {
          ...allowanceDefinition().examples[0]!,
          expectedQuantity: { numerator: 2, denominator: 1 },
        },
      ],
    },
    a = saved(
      await f.command(f.admin, 'allowancePolicy.save', {
        definition: bad,
        idempotencyKey: randomUUID(),
      })
    );
  await assert.rejects(
    f.command(f.admin, 'allowancePolicy.publish', {
      ...a,
      expectedLatestPublishedId: null,
      idempotencyKey: randomUUID(),
    }),
    /examples/
  );
  const good = saved(
      await f.command(f.admin, 'allowancePolicy.save', {
        ...a,
        definition: allowanceDefinition(),
        idempotencyKey: randomUUID(),
      })
    ),
    pub = saved(
      await f.command(f.admin, 'allowancePolicy.publish', {
        ...good,
        expectedLatestPublishedId: null,
        idempotencyKey: randomUUID(),
      })
    );
  const original = await db()
    .select()
    .from(policies)
    .where(eq(policies.id, pub.id));
  const next = saved(
    await f.command(f.admin, 'allowancePolicy.save', {
      ...pub,
      definition: { ...allowanceDefinition(), effectiveFrom: '2030-02-01' },
      idempotencyKey: randomUUID(),
    })
  );
  assert.notEqual(next.id, pub.id);
  await assert.rejects(
    f.command(f.admin, 'allowancePolicy.publish', {
      ...next,
      expectedLatestPublishedId: pub.id,
      idempotencyKey: randomUUID(),
    }),
    /before/
  );
  assert.deepEqual(
    await db().select().from(policies).where(eq(policies.id, pub.id)),
    original
  );
  await assert.rejects(
    f.command(f.admin, 'allowancePolicy.save', {
      ...pub,
      definition: { ...allowanceDefinition(), code: 'NEW' },
      idempotencyKey: randomUUID(),
    }),
    /code/
  );
});
test('allowance editor must explicitly preserve or clear translations', async () => {
  const f = await quantityFixture();
  const definition = {
    ...allowanceDefinition(),
    nameTranslations: { zh: '餐饮津贴' },
  };
  const draft = saved(
    await f.command(f.admin, 'allowancePolicy.save', {
      definition,
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    f.command(f.admin, 'allowancePolicy.save', {
      ...draft,
      definition: allowanceDefinition(),
      idempotencyKey: randomUUID(),
    }),
    /Upgrade the editor/
  );
  const cleared = saved(
    await f.command(f.admin, 'allowancePolicy.save', {
      ...draft,
      definition: { ...definition, nameTranslations: {} },
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal(cleared.version, draft.version + 1);
});
test('BE03 competing chain publications require exact latest ID; same-day newest expires without reviving old rate', async () => {
  const f = await quantityFixture();
  await f.time();
  const pub = await f.publish(),
    v2 = saved(
      await f.command(f.admin, 'allowancePolicy.save', {
        ...pub,
        definition: { ...allowanceDefinition(), effectiveUntil: '2030-03-01' },
        idempotencyKey: randomUUID(),
      })
    ),
    v3 = saved(
      await f.command(f.admin, 'allowancePolicy.save', {
        ...pub,
        definition: { ...allowanceDefinition(), effectiveUntil: '2030-03-01' },
        idempotencyKey: randomUUID(),
      })
    );
  const attempts = await Promise.allSettled(
    [v2, v3].map((v) =>
      f.command(f.admin, 'allowancePolicy.publish', {
        ...v,
        expectedLatestPublishedId: pub.id,
        idempotencyKey: randomUUID(),
      })
    )
  );
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
  await f.time('2030-03-02');
  assert.equal((await f.preview('2030-03-02')).status, 'not_configured');
});
test('BE04 concurrent confirmation claims once; loser has no status/receipt/audit partial effects', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const a = await f.draft(),
    b = await f.draft(),
    results = await Promise.allSettled([f.confirm(a), f.confirm(b)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rows = await db()
    .select()
    .from(statements)
    .where(eq(statements.companyId, f.company.id));
  assert.equal(
    rows.filter((r: { status: string }) => r.status === 'confirmed').length,
    1
  );
  assert.equal(
    rows.filter((r: { status: string }) => r.status === 'draft').length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.companyId, f.company.id),
            eq(hrAuditLog.action, 'work_quantity.statement.confirm')
          )
        )
    ).length,
    1
  );
});
test('BE05 overlapping periods cannot reclaim same source after policy unit/per-site changes; stacking checks existing statements', async () => {
  const f = await quantityFixture();
  await f.time();
  const pub = await f.publish();
  await f.confirm(await f.draft());
  const latest = await f.publish(
    { ...allowanceDefinition(), perSite: true },
    pub
  );
  await assert.rejects(f.confirm(await f.draft()), /sources already|confirmed/);
  await f.command(f.admin, 'allowancePolicy.deactivate', {
    ...latest,
    effectiveOn: '2030-03-01',
    reason: 'Test different existing stacking claim',
    idempotencyKey: randomUUID(),
  });
  const other = {
    ...allowanceDefinition(),
    code: 'MEAL',
    name: 'Distinct rule',
    stackingGroup: 'hours',
  };
  await f.publish(other);
  await assert.rejects(f.confirm(await f.draft()), /sources already|confirmed/);
});
test('BE06 exact statement and paginated list enforce whole current site scope; rates and reasons are private', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.time('2030-03-01', {
    siteId: f.siteB.id,
    startTime: '10:00',
    endTime: '11:00',
  });
  await f.publish();
  const row = await f.confirm(await f.draft()),
    own = await detail(f, row.id, f.contexts.worker!),
    foreman = await detail(f, row.id, f.contexts.foreman!);
  assert.equal(own.reason, null);
  assert.equal(own.preview.allowances[0]!.rateVisibility, 'provided');
  assert.equal(foreman.reason, null);
  assert.equal(foreman.preview.allowances[0]!.rate, null);
  assert.equal(foreman.preview.allowances[0]!.rateVisibility, 'withheld');
  await assert.rejects(detail(f, row.id, f.contexts.finance!));
  await assert.rejects(detail(f, row.id, f.contexts.other!));
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null, version: 2 })
    .where(eq(hrAssignment.id, f.assignmentB.id));
  await assert.rejects(detail(f, row.id, f.contexts.foreman!));
  const page: any = await f.get(f.contexts.foreman!, {
    view: 'statements',
    scope: 'team',
    page: 1,
    pageSize: 1,
  });
  assert.equal(page.total, 0);
  assert.equal(page.items.length, 0);
});
test('BE07 never-confirmed cancelled draft stays private even to target; confirmedOnly filters SQL total for managers', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const row = await f.draft();
  await f.command(f.admin, 'statement.cancel', {
    ...row,
    reason: 'Cancelled unused input',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(detail(f, row.id, f.contexts.worker!));
  const page: any = await f.get(f.admin, {
    view: 'statements',
    scope: 'team',
    status: 'cancelled',
    confirmedOnly: 'true',
  });
  assert.equal(page.total, 0);
  assert.equal(
    (
      (await f.get(f.admin, {
        view: 'statements',
        scope: 'team',
        status: 'cancelled',
      })) as any
    ).total,
    1
  );
});
test('BE08 cross-company IDs, exact receipt actor/scope and payload mismatch are rejected after binding or role changes', async () => {
  const f = await quantityFixture(),
    foreign = await quantityFixture();
  await f.time();
  await f.publish();
  const p = await f.preview(),
    data = {
      personId: f.person.id,
      ...p.period,
      expectedFingerprint: p.sourceFingerprint,
      idempotencyKey: 'x'.repeat(120),
    },
    row = saved(await f.command(f.contexts.hr!, 'statement.create', data));
  assert.deepEqual(
    await f.command(f.contexts.hr!, 'statement.create', data),
    row
  );
  await assert.rejects(
    f.command(f.contexts.hr!, 'statement.create', {
      ...data,
      endOn: '2030-03-02',
    }),
    /Idempotency/
  );
  assert.equal(
    (
      (await f.get(f.contexts.hr!, {
        view: 'receipt',
        requestKey: data.idempotencyKey,
      })) as any
    ).found,
    true
  );
  await assert.rejects(detail(foreign, row.id));
  assert.equal(
    (
      (await f.get(foreign.admin, {
        view: 'receipt',
        requestKey: data.idempotencyKey,
      })) as any
    ).found,
    false
  );
  await db()
    .update(hrMembership)
    .set({ role: 'finance' })
    .where(
      and(
        eq(hrMembership.companyId, f.company.id),
        eq(hrMembership.userId, f.ids.hr!)
      )
    );
  await assert.rejects(f.command(f.contexts.hr!, 'statement.create', data));
  await assert.rejects(
    f.get(f.contexts.hr!, { view: 'receipt', requestKey: data.idempotencyKey })
  );
});
test('BE09 confirming bound self is forbidden even when a different HR created the statement', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const row = await f.draft();
  await db()
    .update(hrMembership)
    .set({ personId: null })
    .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
  await db()
    .update(hrMembership)
    .set({ personId: f.person.id })
    .where(eq(hrMembership.id, f.admin.membershipId));
  const { getContext } = await import('../src/modules/hr/core'),
    bound = await getContext(f.admin.userId, f.company.id);
  await assert.rejects(
    f.command(bound, 'statement.confirm', {
      ...row,
      reason: 'Cannot self-confirm',
      idempotencyKey: randomUUID(),
    }),
    /own/
  );
  assert.equal((await detail(f, row.id, f.contexts.hr!)).canConfirm, true);
});
test('BE10 complete real correction→calculation→approved linked time yields rich late/OT once and one real session', async () => {
  const f = await quantityFixture(),
    rich = await richQuantityDay(f, actualDay);
  await f.publish(adjustmentDefinition(actualDay));
  await f.publish({
    ...allowanceDefinition(actualDay),
    unit: 'occurrence',
    occurrence: 'attendance_session',
    examples: [
      {
        name: 'One session',
        sources: {
          period: { startOn: actualDay, endOn: actualDay },
          days: [
            {
              date: actualDay,
              normalMinutes: 60,
              overtimeMinutes: 0,
              timesheetIds: ['s'],
              sites: [
                {
                  siteId: 's',
                  normalMinutes: 60,
                  overtimeMinutes: 0,
                  timesheetIds: ['s'],
                },
              ],
            },
          ],
          richDays: [],
          sessions: [
            {
              key: 's',
              businessDate: actualDay,
              siteId: 's',
              actualDates: [actualDay],
              timesheetIds: ['s'],
              approvedMinutes: 60,
            },
          ],
          reasonCodes: [],
        },
        expectedQuantity: { numerator: 1, denominator: 1 },
      },
    ],
  });
  const p = await f.preview(actualDay);
  assert.equal(p.status, 'ready', JSON.stringify(p));
  assert.equal(p.sources.richDays[0]!.status, 'verified');
  assert.equal(p.sources.richDays[0]!.counted!.lateArrivalMinutes, 10);
  assert.equal(p.adjustments.length, 1);
  assert.equal(p.adjustments[0]!.deductedMinutes, 15);
  assert.equal(p.sources.sessions.length, 1);
  assert.deepEqual(p.allowances[0]!.quantity, { numerator: 1, denominator: 1 });
  assert.equal(
    JSON.stringify(p.sources.richDays[0]!.timesheetIds),
    JSON.stringify(rich.timesheetIds)
  );
  const statement = await f.confirm(await f.draft(p));
  assert.equal((await detail(f, statement.id)).sourceCurrent, true);
  assert.equal(
    (await detail(f, statement.id, f.contexts.foreman!)).preview.sources
      .richDays[0]!.status,
    'verified'
  );
});
test('quantity sources detect overflow leave and recheck exact managed intervals atomically', async () => {
  const { loadQuantitySources } =
    await import('../src/modules/hr/work-quantities/source-data');
  const { atomic } = await import('../src/core/db/atomic');
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  const {
    hrLeavePolicy,
    hrLeaveBalance,
    hrLeaveLedger,
    hrLeaveManagedRequest,
    hrLeaveSegment,
  } = await import('../src/config/db/hr-leave-management-schema');
  const f = await quantityFixture();
  const date = actualDay,
    previous = new Date(Date.parse(actualDay + 'T00:00:00Z') - 86400000)
      .toISOString()
      .slice(0, 10),
    year = Number(date.slice(0, 4));
  await richQuantityDay(f, date);
  const leaveId = randomUUID(),
    policyId = randomUUID(),
    policyKey = randomUUID(),
    balanceId = randomUUID(),
    segmentId = randomUUID();
  await db().insert(hrLeaveRequest).values({
    id: leaveId,
    companyId: f.company.id,
    personId: f.person.id,
    userId: f.ids.worker!,
    leaveType: 'annual',
    startOn: previous,
    endOn: previous,
    reason: 'Synthetic',
    status: 'approved',
    createdAt: 1,
    updatedAt: 1,
  });
  await db().insert(hrLeavePolicy).values({
    id: policyId,
    companyId: f.company.id,
    key: policyKey,
    revision: 1,
    status: 'published',
    isCurrent: true,
    definitionJson: '{}',
    code: 'synthetic',
    createdBy: f.admin.userId,
    createdAt: 1,
    updatedAt: 1,
  });
  await db().insert(hrLeaveBalance).values({
    id: balanceId,
    companyId: f.company.id,
    personId: f.person.id,
    policyKey,
    year,
    grantedMinutes: 10000,
    updatedAt: 1,
  });
  await db().insert(hrLeaveManagedRequest).values({
    requestId: leaveId,
    companyId: f.company.id,
    policyId,
    policyKey,
    policyName: 'Synthetic',
    balanceId,
    currentStep: 0,
    stepCount: 1,
    durationMinutes: 60,
    unit: 'hours',
    year,
    snapshotJson: '{}',
  });
  await db().insert(hrLeaveSegment).values({
    id: segmentId,
    requestId: leaveId,
    companyId: f.company.id,
    date,
    startMinute: 540,
    endMinute: 600,
    chargeMinutes: 60,
  });
  const input = { personId: f.person.id, startOn: date, endOn: date };
  const loaded = await loadQuantitySources(f.admin, input);
  assert.equal(loaded.sources.richDays[0]?.status, 'unavailable');
  assert.ok(
    loaded.sources.richDays[0]?.reasonCodes.includes(
      'quantity_rich_calendar_or_leave_changed'
    )
  );
  await atomic(() => loaded.guards());
  await db()
    .update(hrLeaveRequest)
    .set({
      startOn: new Date(Date.parse(previous + 'T00:00:00Z') - 86400000)
        .toISOString()
        .slice(0, 10),
    })
    .where(eq(hrLeaveRequest.id, leaveId));
  await assert.rejects(
    atomic(() => loaded.guards()),
    /changed/i
  );
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: previous })
    .where(eq(hrLeaveRequest.id, leaveId));
  // The parent version is deliberately unchanged; guard the actual interval.
  await db()
    .update(hrLeaveSegment)
    .set({ startMinute: 600, endMinute: 660 })
    .where(eq(hrLeaveSegment.id, segmentId));
  await assert.rejects(
    atomic(() => loaded.guards()),
    /changed/i
  );
  // Existing metadata and request versions can survive a corrupted duration.
  await db()
    .update(hrLeaveManagedRequest)
    .set({ durationMinutes: 120 })
    .where(eq(hrLeaveManagedRequest.requestId, leaveId));
  await assert.rejects(
    loadQuantitySources(f.admin, input),
    /Leave time segments are incomplete/
  );
  // Metadata can disappear while the only surviving segment falls outside the
  // queried window. The parent date still makes this request relevant.
  await db()
    .update(hrLeaveManagedRequest)
    .set({ durationMinutes: 60 })
    .where(eq(hrLeaveManagedRequest.requestId, leaveId));
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: date, endOn: date })
    .where(eq(hrLeaveRequest.id, leaveId));
  const outside = new Date(Date.parse(date + 'T00:00:00Z') + 3 * 86400000)
    .toISOString()
    .slice(0, 10);
  await db()
    .update(hrLeaveSegment)
    .set({ date: outside })
    .where(eq(hrLeaveSegment.id, segmentId));
  const beforeOrphan = await loadQuantitySources(f.admin, input);
  await atomic(() => beforeOrphan.guards());
  await db()
    .delete(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, leaveId));
  await assert.rejects(() => atomic(() => beforeOrphan.guards()), /changed/i);
  await assert.rejects(
    () => loadQuantitySources(f.admin, input),
    /Leave time segments are incomplete/
  );
  // Funding history is independently sufficient evidence even if all the
  // segments have also disappeared.
  await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, segmentId));
  await db().insert(hrLeaveLedger).values({
    id: randomUUID(),
    companyId: f.company.id,
    balanceId,
    eventKey: randomUUID(),
    kind: 'reserve',
    minutes: 60,
    reason: 'Synthetic',
    requestId: leaveId,
    actorId: f.admin.userId,
    createdAt: 1,
  });
  await assert.rejects(
    () => loadQuantitySources(f.admin, input),
    /Leave time segments are incomplete/
  );
});

test('BE11 modified linked minutes cannot borrow old detailed buckets, but explicit canonical-only allowances remain usable', async () => {
  const f = await quantityFixture(),
    rich = await richQuantityDay(f, actualDay);
  await f.publish(adjustmentDefinition(actualDay));
  await db()
    .update(hrTimesheet)
    .set({
      normalMinutes: 460,
      otMinutes: 40,
      version: 4,
      remark: 'Old calculation labels are not evidence',
    })
    .where(eq(hrTimesheet.id, rich.timesheetIds[0]!));
  const p = await f.preview(actualDay);
  assert.equal(p.sources.richDays[0]!.status, 'unavailable');
  assert.ok(
    p.sources.richDays[0]!.reasonCodes.includes('quantity_rich_times_modified')
  );
  assert.equal(p.status, 'blocked');
  const policy: any = await f.get(f.admin, { view: 'adjustmentPolicies' });
  await f.command(f.admin, 'adjustmentPolicy.deactivate', {
    id: policy.items[0].id,
    version: 2,
    effectiveOn: actualDay,
    reason: 'Use canonical basis only',
    idempotencyKey: randomUUID(),
  });
  await f.publish(allowanceDefinition(actualDay));
  assert.equal((await f.preview(actualDay)).status, 'ready');
});
test('BE12 overnight rich group requires both linked actual dates and full supervisor site/date scope', async () => {
  const f = await quantityFixture(),
    r = await richQuantityDay(f, actualDay, { night: true });
  await f.publish(adjustmentDefinition(actualDay));
  const p = await f.preview(actualDay);
  assert.equal(p.status, 'ready', JSON.stringify(p));
  assert.equal(p.sources.richDays[0]!.timesheetIds.length, 2);
  assert.equal(p.sources.sessions.length, 1);
  assert.equal(p.sources.days.length, 1);
  const row = await f.confirm(await f.draft(p));
  await db()
    .update(hrAssignment)
    .set({ endOn: actualDay, version: 2 })
    .where(eq(hrAssignment.id, f.assignment.id));
  await assert.rejects(detail(f, row.id, f.contexts.foreman!));
  assert.equal(
    (await detail(f, row.id, f.contexts.worker!)).preview.sources.sessions
      .length,
    1
  );
});

test('BE13 a real source mutation at the write batch boundary rolls back confirmation, claims, receipt and audit', async () => {
  const f = await quantityFixture(),
    time = await f.time();
  await f.publish();
  const row = await f.draft(),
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
      await f.operationsCommand(f.admin, 'time.void', {
        id: time.id,
        version: 3,
        reason: 'Synthetic concurrent source change',
        idempotencyKey: randomUUID(),
      });
    }
    return original.call(q, steps);
  };
  const request = {
    ...row,
    reason: 'Must fail atomically',
    idempotencyKey: randomUUID(),
  };
  try {
    await assert.rejects(
      f.command(f.admin, 'statement.confirm', request),
      /changed|constraint|guard/i
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (await db().select().from(statements).where(eq(statements.id, row.id)))[0]
      .status,
    'draft'
  );
  assert.equal(
    (await db().select().from(claims).where(eq(claims.statementId, row.id)))
      .length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, request.idempotencyKey))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.entityId, row.id),
            eq(hrAuditLog.action, 'work_quantity.statement.confirm')
          )
        )
    ).length,
    0
  );
});
test('BE14 confirmation and cancellation race has one CAS winner and claims follow the committed state', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const row = await f.draft(),
    results = await Promise.allSettled([
      f.confirm(row),
      f.command(f.admin, 'statement.cancel', {
        ...row,
        reason: 'Concurrent cancel',
        idempotencyKey: randomUUID(),
      }),
    ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const [stored] = await db()
      .select()
      .from(statements)
      .where(eq(statements.id, row.id)),
    active = await db()
      .select()
      .from(claims)
      .where(and(eq(claims.statementId, row.id), eq(claims.active, 1)));
  assert.equal(active.length > 0, stored.status === 'confirmed');
});
test('BE15 next-actual-month approved payroll freezes confirm/replacement/cancel without deleting historical claims', async () => {
  const f = await quantityFixture(),
    day = '2026-09-30';
  await richQuantityDay(f, day, { night: true });
  await f.publish(adjustmentDefinition(day));
  const row = await f.confirm(await f.draft(await f.preview(day))),
    p = await f.preview(day),
    replacement = saved(
      await f.command(f.admin, 'statement.replace', {
        ...row,
        expectedFingerprint: p.sourceFingerprint,
        idempotencyKey: randomUUID(),
      })
    );
  const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
  await db().insert(hrPayroll).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    period: '2026-10',
    grossCents: 100,
    status: 'approved',
    createdBy: f.admin.userId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const before = await db()
    .select()
    .from(claims)
    .where(eq(claims.statementId, row.id));
  await assert.rejects(f.confirm(replacement), /payroll|freezes/);
  await assert.rejects(
    f.command(f.admin, 'statement.cancel', {
      ...row,
      reason: 'Blocked by next month adoption',
      idempotencyKey: randomUUID(),
    }),
    /payroll|freezes/
  );
  assert.equal(
    JSON.stringify(
      await db().select().from(claims).where(eq(claims.statementId, row.id))
    ),
    JSON.stringify(before)
  );
  const old = await detail(f, row.id);
  assert.equal(old.canCancel, false);
  assert.equal((await detail(f, replacement.id)).canConfirm, false);
});
test('BE16 work-quantity reasons remain in manager audit only, not finance time-read/audit-read workspace', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const row = await f.draft();
  await f.command(f.admin, 'statement.confirm', {
    ...row,
    reason: 'SYNTHETIC_PRIVATE_QUANTITY_JUDGEMENT',
    idempotencyKey: randomUUID(),
  });
  const { getWorkspace } = await import('../src/modules/hr/core');
  const admin = await getWorkspace(f.admin, { audit: true, timeline: 'none' }),
    finance = await getWorkspace(f.contexts.finance!, {
      audit: true,
      timeline: 'none',
    });
  assert.ok(
    JSON.stringify(admin.auditLogs).includes(
      'SYNTHETIC_PRIVATE_QUANTITY_JUDGEMENT'
    )
  );
  assert.equal(
    JSON.stringify(finance.auditLogs).includes(
      'SYNTHETIC_PRIVATE_QUANTITY_JUDGEMENT'
    ),
    false
  );
});
