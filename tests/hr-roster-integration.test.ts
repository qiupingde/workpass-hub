import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import { hrMembership } from '../src/config/db/hr-core-schema';
import { hrOperationReceipt } from '../src/config/db/hr-operations-schema';
import { hrScheduleAssignment } from '../src/config/db/hr-scheduling-schema';
import type {
  RosterMutationResult,
  RosterPlanCopy,
} from '../src/config/hr/roster';
import type {
  ScheduleMonth,
  SchedulePreview,
} from '../src/config/hr/scheduling';
import { checkerFor } from './helpers/hr-independent-checker';
import {
  addDay,
  command,
  coreCommand,
  create,
  day,
  db,
  definition,
  detail,
  fixture,
  get,
  getScheduling,
  listItems,
  operationsCommand,
  preview,
  publish,
  readDay,
  scheduleCommand,
  shift,
  team,
  weekday,
  withdraw,
} from './helpers/hr-roster-fixture';

test('foreman month projections and exact historical reads recheck the entire overnight scope', async () => {
  const f = await fixture(2),
    end = '2035-06-30',
    person = f.people[1]!;
  const night = await shift(f.admin, {
    code: 'SCOPE_NIGHT',
    days: definition.days.map((d) => ({
      ...d,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [],
    })),
  });
  const plan = await create(f, {
    startOn: end,
    endOn: end,
    selection: { mode: 'explicit', personIds: [person.id] },
    template: { kind: 'shift', shiftId: night.id },
  });
  await publish(f.admin, plan.id);
  const input = {
    personId: person.id,
    businessDate: end,
    observed: [{ startMinute: 1320, endMinute: 1800 }],
    actualBreaks: [],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const calculated = (await scheduleCommand(
    f.admin,
    'preview',
    input
  )) as SchedulePreview;
  const saved = (await scheduleCommand(f.admin, 'snapshot.save', {
    input,
    expectedFingerprint: calculated.fingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const before: any = await getScheduling(f.foreman, {
    view: 'snapshots',
    id: saved.id,
  });
  assert.equal(before.items[0].id, saved.id);
  await coreCommand(f.admin, 'assignment.save', {
    id: person.assignmentId,
    version: 1,
    personId: person.id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2035-01-01',
    endOn: end,
  });
  const projected = (await getScheduling(f.foreman, {
    view: 'month',
    personId: person.id,
    month: '2035-06',
  })) as ScheduleMonth;
  const denied = projected.days.find((d) => d.businessDate === end)!;
  assert.equal(denied.status, 'outside_scope');
  assert.equal(denied.snapshotId, null);
  assert.equal(denied.assignmentId, null);
  assert.ok(!denied.scheduleSource?.selected);
  await assert.rejects(
    getScheduling(f.foreman, { view: 'snapshots', id: saved.id })
  );
  const admin: any = await getScheduling(f.admin, {
    view: 'snapshots',
    id: saved.id,
  });
  assert.equal(admin.items[0].id, saved.id);
  const second = await fixture();
  await assert.rejects(get(second.admin, { view: 'plan', id: plan.id }));
  await assert.rejects(
    getScheduling(second.admin, { view: 'snapshots', id: saved.id })
  );
});

test('adding a shadowed candidate or a display-only lock preserves calculation semantics while stale prepared writes remain invalid', async () => {
  const f = await fixture(),
    t = await team(f),
    p = await create(f);
  await publish(f.admin, p.id);
  const input = {
    personId: f.people[0]!.id,
    businessDate: day,
    observed: [{ startMinute: 540, endMinute: 1080 }],
    actualBreaks: [],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const { preparePreview, snapshotSourceGuards } =
    await import('../src/modules/hr/scheduling/preview');
  const { atomic } = await import('../src/core/db/atomic');
  const prepared = await preparePreview(f.admin, input);
  const lower = await create(f, { sourceKind: 'team', sourceId: t.id });
  await publish(f.admin, lower.id);
  const afterLower = (await scheduleCommand(
    f.admin,
    'preview',
    input
  )) as SchedulePreview;
  assert.equal(afterLower.fingerprint, prepared.preview.fingerprint);
  await assert.rejects(
    atomic(() => snapshotSourceGuards(f.admin, prepared)),
    'the old candidate-set claim remains invalid even though minutes are unchanged'
  );
  const current = await readDay(f.admin, f.people[0]!.id);
  await command(f.admin, 'day.lock', {
    personId: f.people[0]!.id,
    businessDate: day,
    version: current.dayControl.version,
    reason: 'Synthetic metadata-only lock',
    idempotencyKey: randomUUID(),
  });
  const afterLock = (await scheduleCommand(
    f.admin,
    'preview',
    input
  )) as SchedulePreview;
  assert.equal(afterLock.fingerprint, afterLower.fingerprint);
});

test('adjacent business days reserve the full overnight span including breaks, while exact half-open boundaries remain legal', async () => {
  const f = await fixture();
  const night = await shift(f.admin, {
    code: 'NIGHT',
    days: definition.days.map((d) => ({
      ...d,
      startMinute: 1320,
      endMinute: 2040,
      breaks: [{ startMinute: 1920, endMinute: 2040 }],
    })),
  });
  const first = await create(f, {
    template: { kind: 'shift', shiftId: night.id },
  });
  await publish(f.admin, first.id);
  const next = await create(f, { startOn: addDay(day), endOn: addDay(day) });
  const blocked = await preview(f.admin, next.id);
  assert.equal(blocked.ready, false);
  assert.equal(
    blocked.counts.errors,
    1,
    '09:00 lies inside the previous overnight break, which still occupies the shift window'
  );
  assert.equal(
    (await readDay(f.admin, f.people[0]!.id, addDay(day))).scheduleSource
      .status,
    'unassigned'
  );
  const touching = await shift(f.admin, {
    code: 'TOUCHING',
    days: definition.days.map((d) => ({ ...d, startMinute: 600 })),
  });
  await command(f.admin, 'plan.update', {
    id: next.id,
    version: blocked.version,
    template: { kind: 'shift', shiftId: touching.id },
    reason: 'Synthetic exact boundary',
    idempotencyKey: randomUUID(),
  });
  await publish(f.admin, next.id);
  assert.equal(
    (await readDay(f.admin, f.people[0]!.id, addDay(day))).rule?.startMinute,
    600
  );
});

test('withdrawing an overnight source checks its old next-month span even when the replacement is unassigned', async () => {
  const f = await fixture(),
    monthEnd = '2035-06-30';
  const night = await shift(f.admin, {
    code: 'MONTHEND',
    days: definition.days.map((d) => ({
      ...d,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [],
    })),
  });
  const p = await create(f, {
    startOn: monthEnd,
    endOn: monthEnd,
    template: { kind: 'shift', shiftId: night.id },
  });
  await publish(f.admin, p.id);
  const payroll = await operationsCommand(f.admin, 'payroll.create', {
    personId: f.people[0]!.id,
    period: '2035-07',
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic reviewed month',
  });
  const removal = await withdraw(
      f,
      p.id,
      [f.people[0]!.id],
      monthEnd,
      monthEnd
    ),
    blocked = await preview(f.admin, removal.id);
  assert.equal(blocked.ready, false);
  assert.equal(blocked.counts.errors, 1);
  const items = await listItems(f.admin, removal.id);
  assert.ok(
    items[0]!.issues.some(
      (i) =>
        i.severity === 'error' &&
        (i.relatedRecord?.type === 'payroll' || i.code.includes('payroll'))
    )
  );
  assert.equal((await detail(f.admin, p.id)).counts.active, 1);
});

test('all matching captures every page once, preserves exclusions and advances preview only through POST', async () => {
  const f = await fixture(53),
    lockedPerson = f.people[0]!.id;
  await command(f.admin, 'day.lock', {
    personId: lockedPerson,
    businessDate: day,
    version: 0,
    reason: 'Synthetic lock',
    idempotencyKey: randomUUID(),
  });
  const p = await create(f, {
    endOn: addDay(day, 2),
    selection: {
      mode: 'all_matching',
      search: 'Synthetic worker',
      excludedPersonIds: [f.people[52]!.id],
    },
    exclusions: { dates: [addDay(day, 2)], weekdays: [], locked: true },
  });
  const before = await detail(f.admin, p.id);
  assert.equal(before.counts.people, 52);
  assert.equal(before.counts.personDays, 156);
  assert.equal(before.counts.excluded, 53);
  assert.equal(before.counts.included, 103);
  assert.equal(before.previewProcessed, 0);
  const captured = await listItems(f.admin, p.id);
  assert.equal(captured.length, 156);
  assert.equal(new Set(captured.map((i) => i.personId)).size, 52);
  assert.ok(captured.every((i) => i.personId !== f.people[52]!.id));
  const later = await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic worker later',
    status: 'active',
  });
  assert.ok(
    (await listItems(f.admin, p.id)).every((i) => i.personId !== later.id)
  );
  assert.equal(
    (await detail(f.admin, p.id)).previewProcessed,
    0,
    'GET never advances work'
  );
  await publish(f.admin, p.id);
  assert.equal((await detail(f.admin, p.id)).counts.active, 103);
  assert.equal(
    (await readDay(f.admin, lockedPerson)).scheduleSource.status,
    'unassigned'
  );
  assert.equal(
    (await readDay(f.admin, f.people[51]!.id, addDay(day))).scheduleSource
      .status,
    'scheduled'
  );
});

test('team member date windows are captured exactly; joining a team grants no worksite scope and later exits retain published sources', async () => {
  const f = await fixture(3),
    t = await team(f, [0, 1]);
  await command(f.admin, 'member.save', {
    id: t.members[1]!.id,
    version: 1,
    teamId: t.id,
    personId: f.people[1]!.id,
    startOn: addDay(day),
    endOn: addDay(day, 2),
    status: 'active',
    reason: 'Synthetic partial window',
    idempotencyKey: randomUUID(),
  });
  const p = await create(f, {
    sourceKind: 'team',
    sourceId: t.id,
    endOn: addDay(day, 2),
    selection: { mode: 'all_matching' },
  });
  const captured = await listItems(f.admin, p.id);
  assert.equal(captured.length, 5);
  assert.deepEqual(
    captured
      .filter((i) => i.personId === f.people[1]!.id)
      .map((i) => i.businessDate)
      .sort(),
    [addDay(day), addDay(day, 2)]
  );
  await command(f.admin, 'member.save', {
    teamId: t.id,
    personId: f.people[2]!.id,
    startOn: day,
    endOn: null,
    status: 'active',
    reason: 'Synthetic late join',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await listItems(f.admin, p.id)).length, 5);
  await publish(f.admin, p.id);
  const current = await readDay(f.employee, f.people[0]!.id);
  assert.equal(current.scheduleSource.selected?.kind, 'team');
  await assert.rejects(get(f.employee, { view: 'plan', id: p.id }));
  await assert.rejects(readDay(f.employee, f.people[1]!.id));
  const cancelled = (await command(f.admin, 'member.save', {
    id: t.members[0]!.id,
    version: 1,
    teamId: t.id,
    personId: f.people[0]!.id,
    startOn: '2035-01-01',
    endOn: null,
    status: 'cancelled',
    reason: 'Synthetic explicit exit',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  assert.equal(cancelled.futurePublishedPersonDays, 3);
  assert.equal(
    (await readDay(f.employee, f.people[0]!.id)).scheduleSource.selected?.id,
    current.scheduleSource.selected?.id
  );
});

test('four source layers resolve once and withdrawal reveals lower layers without reclassifying materialized assignments', async () => {
  const f = await fixture(),
    t = await team(f);
  const site = await create(f, { sourceKind: 'site', sourceId: f.site.id });
  await publish(f.admin, site.id);
  const teamPlan = await create(f, { sourceKind: 'team', sourceId: t.id });
  await publish(f.admin, teamPlan.id);
  const personal = await create(f);
  await publish(f.admin, personal.id);
  const override = await create(f, {
    sourceKind: 'day_override',
    template: { kind: 'unassigned' },
  });
  await publish(f.admin, override.id);
  let current = await readDay(f.employee, f.people[0]!.id);
  assert.equal(current.scheduleSource.status, 'unassigned');
  assert.equal(current.scheduleSource.unassignedReason, 'explicit');
  assert.equal(current.scheduleSource.selected?.kind, 'day_override');
  assert.equal(
    current.scheduleSource.shadowedCandidateCount,
    3,
    'one candidate per logical source, no duplicate materialized assignment'
  );
  for (const [plan, expected] of [
    [override, 'person'],
    [personal, 'team'],
    [teamPlan, 'site'],
    [site, null],
  ] as const) {
    const removal = await withdraw(f, plan.id);
    await publish(f.admin, removal.id);
    current = await readDay(f.employee, f.people[0]!.id);
    assert.equal(current.scheduleSource.selected?.kind ?? null, expected);
    assert.equal(
      (await detail(f.admin, plan.id)).status,
      'published',
      'source history remains published after explicit withdrawal'
    );
  }
  assert.equal(current.scheduleSource.unassignedReason, 'no_source');
});

test('a shadowed conflicting lower source is a real mutation, while withdrawing the covering source cannot reveal that conflict', async () => {
  const f = await fixture(),
    t1 = await team(f),
    t2 = await team(f);
  const personal = await create(f);
  await publish(f.admin, personal.id);
  for (const t of [t1, t2]) {
    const p = await create(f, { sourceKind: 'team', sourceId: t.id });
    const ready = await preview(f.admin, p.id);
    assert.equal(ready.counts.changed, 1);
    assert.equal(ready.counts.selectedChanged, 0);
    await publish(f.admin, p.id);
  }
  const removal = await withdraw(f, personal.id),
    blocked = await preview(f.admin, removal.id);
  assert.equal(blocked.ready, false);
  assert.equal(blocked.counts.errors, 1);
  assert.equal(
    (await readDay(f.admin, f.people[0]!.id)).scheduleSource.selected?.kind,
    'person'
  );
  await assert.rejects(
    command(f.admin, 'plan.publish', {
      id: removal.id,
      version: blocked.version,
      manifestHash: blocked.manifestHash,
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal((await detail(f.admin, personal.id)).counts.active, 1);
});

test('weekly copying uses the target weekday, day-pattern copying repeats source rules, and neither promotes a team source', async () => {
  const f = await fixture(),
    t = await team(f);
  const varied = await shift(f.admin, {
    code: 'VARIED',
    days: definition.days.map((d) => ({
      ...d,
      startMinute: 480 + d.weekday * 15,
    })),
  });
  const p = await create(f, {
    sourceKind: 'team',
    sourceId: t.id,
    endOn: addDay(day),
    template: { kind: 'shift', shiftId: varied.id },
  });
  await publish(f.admin, p.id);
  const base: RosterPlanCopy = {
    name: 'Synthetic copy',
    sourceKind: 'team',
    sourceId: t.id,
    startOn: addDay(day, 6),
    endOn: addDay(day, 10),
    sourceStartOn: day,
    sourceEndOn: addDay(day),
    selection: { mode: 'explicit', personIds: [f.people[0]!.id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    mode: 'weekly_rule',
    missingSource: 'exclude',
    reason: 'Synthetic copy acceptance',
    idempotencyKey: randomUUID(),
  };
  for (const mode of ['weekly_rule', 'day_pattern'] as const) {
    const offset = mode === 'weekly_rule' ? 6 : 20;
    const copied = (await command(f.admin, 'plan.copy', {
      ...base,
      mode,
      startOn: addDay(day, offset),
      endOn: addDay(day, offset + 4),
      idempotencyKey: randomUUID(),
    })) as RosterMutationResult;
    await publish(f.admin, copied.id);
    for (let i = 0; i < 5; i++) {
      const target = addDay(day, offset + i),
        result = await readDay(f.employee, f.people[0]!.id, target);
      const expectedWeekday = weekday(
        mode === 'weekly_rule' ? target : addDay(day, i % 2)
      );
      assert.equal(result.rule?.startMinute, 480 + expectedWeekday * 15);
      assert.equal(result.rule?.weekday, weekday(target));
      assert.equal(result.scheduleSource.selected?.kind, 'team');
    }
  }
});

test('locking an unassigned date preserves read access and blocks both plan publication and the legacy assignment endpoint', async () => {
  const f = await fixture(),
    p = await create(f);
  const prepared = await preview(f.admin, p.id),
    personId = f.people[0]!.id;
  const locked = (await command(f.admin, 'day.lock', {
    personId,
    businessDate: day,
    version: 0,
    reason: 'Synthetic confidential HR reason',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  const employee = await readDay(f.employee, personId);
  assert.equal(employee.scheduleSource.status, 'unassigned');
  assert.equal(employee.dayControl.locked, true);
  assert.equal(employee.dayControl.reason, null);
  assert.ok(!JSON.stringify(employee).includes('confidential'));
  await assert.rejects(
    command(f.admin, 'plan.publish', {
      id: p.id,
      version: prepared.version,
      manifestHash: prepared.manifestHash,
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    scheduleCommand(f.admin, 'assignment.save', {
      personId,
      shiftId: f.shift.id,
      startOn: day,
      endOn: day,
      idempotencyKey: randomUUID(),
    })
  );
  await command(f.admin, 'day.unlock', {
    personId,
    businessDate: day,
    version: locked.version,
    reason: 'Synthetic unlock',
    idempotencyKey: randomUUID(),
  });
  const current = await detail(f.admin, p.id);
  await command(f.admin, 'plan.preview', {
    id: p.id,
    version: current.version,
    restart: true,
    idempotencyKey: randomUUID(),
  });
  await publish(f.admin, p.id);
  const materialized = (await listItems(f.admin, p.id))[0]!;
  const source = (await readDay(f.admin, personId)).scheduleSource.selected!;
  assert.equal(source.id, materialized.id);
  assert.ok(source.assignmentId);
  await assert.rejects(
    scheduleCommand(f.admin, 'assignment.cancel', {
      id: source.assignmentId,
      version: 1,
      reason: 'Attempt to bypass authoritative plan item',
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal((await detail(f.admin, p.id)).counts.active, 1);
});

test('same original publish request recovers after a lost response; changed payload and revoked access cannot reuse the receipt', async () => {
  const f = await fixture(),
    p = await create(f),
    published = await publish(f.admin, p.id);
  const replay = (await command(
    f.admin,
    'plan.publish',
    published.input
  )) as RosterMutationResult;
  assert.equal(replay.id, published.result.id);
  assert.equal(replay.replayed, true);
  const receipt = (await get(f.admin, {
    view: 'receipt',
    requestKey: published.input.idempotencyKey,
  })) as RosterMutationResult;
  assert.equal(receipt.id, p.id);
  await assert.rejects(
    command(f.admin, 'plan.publish', {
      ...published.input,
      manifestHash: 'different',
    })
  );
  await assert.rejects(
    get(f.employee, {
      view: 'receipt',
      requestKey: published.input.idempotencyKey,
    })
  );
  await assert.rejects(get(f.finance, { view: 'plans' }));
  const assignments = await db()
    .select()
    .from(hrScheduleAssignment)
    .where(eq(hrScheduleAssignment.companyId, f.company.id));
  assert.equal(assignments.length, 1);
  await db()
    .update(hrMembership)
    .set({ active: false, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(command(f.admin, 'plan.publish', published.input));
  await assert.rejects(
    get(f.admin, {
      view: 'receipt',
      requestKey: published.input.idempotencyKey,
    })
  );
});

test('a last-item lock committed after preflight rolls back the entire real publish batch', async () => {
  const f = await fixture(12),
    p = await create(f),
    ready = await preview(f.admin, p.id);
  const last = (await listItems(f.admin, p.id)).at(-1)!,
    q = db(),
    originalBatch = q.batch;
  const input = {
    id: p.id,
    version: ready.version,
    manifestHash: ready.manifestHash,
    idempotencyKey: randomUUID(),
  };
  let injected = false;
  // The public lock commits between preflight and the actual SQLite/D1 batch. SQL and rollback remain real.
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await command(f.admin, 'day.lock', {
        personId: last.personId,
        businessDate: last.businessDate,
        version: 0,
        reason: 'Synthetic concurrent last-item lock',
        idempotencyKey: randomUUID(),
      });
    }
    return originalBatch.call(q, statements);
  };
  try {
    await assert.rejects(command(f.admin, 'plan.publish', input));
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal((await detail(f.admin, p.id)).status, 'draft');
  assert.ok(
    (await listItems(f.admin, p.id)).every((i) => i.lifecycle === 'staged')
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrScheduleAssignment)
        .where(eq(hrScheduleAssignment.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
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
  assert.equal(
    (await readDay(f.admin, last.personId!, last.businessDate!)).dayControl
      .locked,
    true,
    'independent concurrent writer remains committed'
  );
});
