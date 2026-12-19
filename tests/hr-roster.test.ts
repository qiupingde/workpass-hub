import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import { hrPerson } from '../src/config/db/hr-core-schema';
import { hrOperationReceipt } from '../src/config/db/hr-operations-schema';
import {
  hrSchedulePlan,
  hrSchedulePlanItem,
  hrScheduleTeamMember,
} from '../src/config/db/hr-roster-schema';
import {
  hrScheduleAssignment,
  hrScheduleSnapshot,
} from '../src/config/db/hr-scheduling-schema';
import type {
  RosterCandidate,
  RosterMutationResult,
  RosterPage,
  RosterPlan,
  RosterPlanItem,
  RosterTeam,
} from '../src/config/hr/roster';
import type {
  SchedulePage,
  SchedulePreview,
  ScheduleSnapshot,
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
  listItems,
  operationsCommand,
  preview,
  publish,
  readDay,
  scheduleCommand,
  shift,
  team,
  withdraw,
} from './helpers/hr-roster-fixture';

test('BE01: company and role boundaries reject foreign sources and prevent employee or finance management', async () => {
  const f = await fixture(),
    other = await fixture(),
    t = await team(other);
  await assert.rejects(
    create(f, { sourceKind: 'team', sourceId: t.id }),
    /not found/i
  );
  await assert.rejects(
    create(f, {
      selection: { mode: 'explicit', personIds: [other.people[0]!.id] },
    }),
    /outside/
  );
  const p = await create(f, {
      template: { kind: 'shift', shiftId: other.shift.id },
    }),
    blocked = await preview(f.admin, p.id);
  assert.equal(blocked.counts.errors, 1);
  assert.equal(
    (await listItems(f.admin, p.id))[0]!.issues[0]!.code,
    'shift_not_effective'
  );
  for (const ctx of [f.employee, f.finance, f.foreman]) {
    await assert.rejects(get(ctx, { view: 'plans' }));
    await assert.rejects(
      command(ctx, 'day.lock', {
        personId: f.people[0]!.id,
        businessDate: day,
        version: 0,
        reason: 'Not authorized',
        idempotencyKey: randomUUID(),
      })
    );
  }
  await assert.rejects(readDay(f.employee, other.people[0]!.id));
  await assert.rejects(
    get(other.admin, { view: 'plan', id: p.id }),
    /not found/i
  );
});
test('BE02: exact same-team membership intervals cannot overlap or rebind identities', async () => {
  const f = await fixture(2),
    t = await team(f, [0]);
  await assert.rejects(
    command(f.admin, 'member.save', {
      teamId: t.id,
      personId: f.people[0]!.id,
      startOn: day,
      endOn: addDay(day),
      status: 'active',
      reason: 'Overlapping window',
      idempotencyKey: randomUUID(),
    }),
    /overlap/
  );
  await assert.rejects(
    command(f.admin, 'member.save', {
      id: t.members[0]!.id,
      version: 1,
      teamId: t.id,
      personId: f.people[1]!.id,
      startOn: day,
      endOn: null,
      status: 'active',
      reason: 'Forbidden rebind',
      idempotencyKey: randomUUID(),
    }),
    /rebound/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrScheduleTeamMember)
        .where(eq(hrScheduleTeamMember.teamId, t.id))
    ).length,
    1
  );
});
test('BE03: 5001-plus person-days and duplicate fixed selections fail before creating a draft', async () => {
  const f = await fixture(14);
  await assert.rejects(
    create(f, { startOn: '2035-01-01', endOn: '2035-12-31' }),
    /5000/
  );
  await assert.rejects(
    create(f, {
      selection: {
        mode: 'explicit',
        personIds: [f.people[0]!.id, f.people[0]!.id],
      },
    })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrSchedulePlan)
        .where(eq(hrSchedulePlan.companyId, f.company.id))
    ).length,
    0
  );
});
test('BE04: copying an expired exact shift blocks target dates without promoting the source layer', async () => {
  const f = await fixture(),
    oldShift = await shift(f.admin, { code: 'EXPIRES', validUntil: day }),
    original = await create(f, {
      template: { kind: 'shift', shiftId: oldShift.id },
    });
  await publish(f.admin, original.id);
  const copied = (await command(f.admin, 'plan.copy', {
    name: 'Expired copy',
    sourceKind: 'person',
    startOn: addDay(day),
    endOn: addDay(day),
    sourceStartOn: day,
    sourceEndOn: day,
    mode: 'day_pattern',
    missingSource: 'exclude',
    selection: { mode: 'explicit', personIds: [f.people[0]!.id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    reason: 'Copy must respect version validity',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  const blocked = await preview(f.admin, copied.id);
  assert.equal(blocked.ready, false);
  assert.equal(blocked.counts.errors, 1);
  assert.equal(
    (await listItems(f.admin, copied.id))[0]!.issues[0]!.code,
    'shift_not_effective'
  );
});
test('BE05: missing copy sources are excluded by default and require an explicit highest-level unassigned choice', async () => {
  const f = await fixture(),
    t = await team(f);
  const input = {
    name: 'Missing source',
    sourceKind: 'team',
    sourceId: t.id,
    startOn: day,
    endOn: day,
    sourceStartOn: addDay(day, -2),
    sourceEndOn: addDay(day, -1),
    mode: 'day_pattern',
    selection: { mode: 'explicit', personIds: [f.people[0]!.id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    reason: 'Explicit missing source handling',
  };
  const skipped = (await command(f.admin, 'plan.copy', {
      ...input,
      missingSource: 'exclude',
      idempotencyKey: randomUUID(),
    })) as RosterMutationResult,
    p = await preview(f.admin, skipped.id);
  assert.equal(p.counts.excluded, 1);
  assert.equal(p.ready, false);
  await assert.rejects(
    command(f.admin, 'plan.publish', {
      id: p.id,
      version: p.version,
      manifestHash: p.manifestHash,
      idempotencyKey: randomUUID(),
    }),
    /no changes/
  );
  const explicit = (await command(f.admin, 'plan.copy', {
    ...input,
    missingSource: 'explicit_unassigned',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  await publish(f.admin, explicit.id);
  const resolved = await readDay(f.employee, f.people[0]!.id);
  assert.equal(resolved.scheduleSource.status, 'unassigned');
  assert.equal(resolved.scheduleSource.unassignedReason, 'explicit');
  assert.equal(resolved.scheduleSource.selected?.kind, 'day_override');
  assert.equal(resolved.rule, null);
});
test('BE06: an explicit versioned same-level replacement changes both item and materialized assignment atomically', async () => {
  const f = await fixture(),
    first = await create(f);
  await publish(f.admin, first.id);
  const [old] = await listItems(f.admin, first.id),
    oldSource = (await readDay(f.admin, f.people[0]!.id)).scheduleSource
      .selected!;
  const next = await create(f),
    [item] = await listItems(f.admin, next.id);
  let p = await detail(f.admin, next.id);
  await command(f.admin, 'plan.update', {
    id: p.id,
    version: p.version,
    items: [
      {
        id: item!.id,
        version: item!.version,
        replacementSources: [
          { recordType: 'plan_item', id: old!.id, version: old!.version },
        ],
        reason: 'Explicit replacement',
      },
    ],
    idempotencyKey: randomUUID(),
  });
  await publish(f.admin, next.id);
  assert.equal((await detail(f.admin, first.id)).counts.replaced, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrScheduleAssignment)
        .where(eq(hrScheduleAssignment.id, oldSource.assignmentId!))
    )[0]!.status,
    'replaced'
  );
  assert.equal(
    (await readDay(f.admin, f.people[0]!.id)).scheduleSource.selected?.planId,
    next.id
  );
  await assert.rejects(
    command(f.admin, 'plan.update', {
      id: first.id,
      version: (await detail(f.admin, first.id)).version,
      reason: 'Published immutable',
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
});
test('BE07: stale replacement references and cross-layer removal cannot silently replace sources', async () => {
  const f = await fixture(),
    t = await team(f),
    low = await create(f, { sourceKind: 'team', sourceId: t.id });
  await publish(f.admin, low.id);
  const [source] = await listItems(f.admin, low.id),
    p = await create(f),
    [item] = await listItems(f.admin, p.id);
  await command(f.admin, 'plan.update', {
    id: p.id,
    version: 1,
    items: [
      {
        id: item!.id,
        version: 1,
        replacementSources: [
          { recordType: 'plan_item', id: source!.id, version: source!.version },
        ],
      },
    ],
    idempotencyKey: randomUUID(),
  });
  const blocked = await preview(f.admin, p.id);
  assert.equal(blocked.counts.errors, 1);
  assert.equal(
    (await listItems(f.admin, p.id))[0]!.issues[0]!.code,
    'source_changed'
  );
  assert.equal((await detail(f.admin, low.id)).counts.active, 1);
});
test('BE08: materialized assignments cannot bypass plan lifecycle through old replace or cancel commands', async () => {
  const f = await fixture(),
    p = await create(f);
  await publish(f.admin, p.id);
  const source = (await readDay(f.admin, f.people[0]!.id)).scheduleSource
    .selected!;
  await assert.rejects(
    scheduleCommand(f.admin, 'assignment.cancel', {
      id: source.assignmentId,
      version: 1,
      reason: 'Forbidden bypass',
      idempotencyKey: randomUUID(),
    }),
    /published roster source/
  );
  await assert.rejects(
    scheduleCommand(f.admin, 'assignment.replace', {
      id: source.assignmentId,
      version: 1,
      shiftId: f.shift.id,
      reason: 'Forbidden bypass',
      idempotencyKey: randomUUID(),
    }),
    /published roster source/
  );
  assert.equal((await detail(f.admin, p.id)).counts.active, 1);
});
test('BE09: inactive team and employee remain selectable for explicit withdrawal without granting new capture eligibility', async () => {
  const f = await fixture(),
    t = await team(f),
    p = await create(f, { sourceKind: 'team', sourceId: t.id });
  await publish(f.admin, p.id);
  await command(f.admin, 'team.save', {
    id: t.id,
    version: 1,
    code: ((await get(f.admin, { view: 'teams' })) as RosterPage<RosterTeam>)
      .items[0]!.code,
    name: 'Inactive team',
    status: 'inactive',
    idempotencyKey: randomUUID(),
  });
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, f.people[0]!.id));
  await coreCommand(f.admin, 'person.save', {
    id: person!.id,
    version: person!.version,
    status: 'inactive',
  });
  const available = (await get(f.admin, {
    view: 'candidates',
    sourcePlanId: p.id,
    startOn: day,
    endOn: day,
  })) as RosterPage<RosterCandidate>;
  assert.equal(available.total, 1);
  assert.equal(available.items[0]!.id, person!.id);
  await assert.rejects(
    create(f, { sourceKind: 'team', sourceId: t.id }),
    /outside/
  );
  const w = await withdraw(f, p.id);
  await publish(f.admin, w.id);
  assert.equal((await detail(f.admin, p.id)).counts.withdrawn, 1);
});
test('BE10: saved snapshot reasons and historic mutation capabilities are redacted without altering stored JSON', async () => {
  const f = await fixture(),
    p = await create(f);
  await publish(f.admin, p.id);
  const current = await readDay(f.admin, f.people[0]!.id);
  await command(f.admin, 'day.lock', {
    personId: f.people[0]!.id,
    businessDate: day,
    version: current.dayControl.version,
    reason: 'Synthetic private HR lock explanation',
    idempotencyKey: randomUUID(),
  });
  const input = {
      personId: f.people[0]!.id,
      businessDate: day,
      observed: [{ startMinute: 540, endMinute: 1080 }],
      actualBreaks: [],
      earlyOvertimeConfirmed: false,
      lateOvertimeConfirmed: false,
    },
    calculated = (await scheduleCommand(
      f.admin,
      'preview',
      input
    )) as SchedulePreview,
    saved = (await scheduleCommand(f.admin, 'snapshot.save', {
      input,
      expectedFingerprint: calculated.fingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string };
  const [before] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  const { getScheduling } = await import('../src/modules/hr/scheduling');
  const page = (await getScheduling(f.employee, {
    view: 'snapshots',
    id: saved.id,
  })) as SchedulePage<ScheduleSnapshot>;
  assert.equal(page.items[0]!.preview.source.dayControl?.reason, null);
  assert.equal(page.items[0]!.preview.source.dayControl?.canUnlock, false);
  assert.equal(page.items[0]!.preview.canSaveSnapshot, false);
  assert.equal(
    (
      await db()
        .select()
        .from(hrScheduleSnapshot)
        .where(eq(hrScheduleSnapshot.id, saved.id))
    )[0]!.previewJson,
    before!.previewJson
  );
});
test('BE11: plan editing invalidates every preview page and old publish manifests cannot be reused', async () => {
  const f = await fixture(3),
    p = await create(f),
    ready = await preview(f.admin, p.id),
    oldManifest = ready.manifestHash!;
  await command(f.admin, 'plan.update', {
    id: p.id,
    version: ready.version,
    template: { kind: 'shift', shiftId: f.shift.id },
    idempotencyKey: randomUUID(),
  });
  const next = await detail(f.admin, p.id);
  assert.equal(next.previewProcessed, 0);
  assert.equal(next.previewComplete, false);
  assert.equal(next.manifestHash, null);
  await assert.rejects(
    command(f.admin, 'plan.publish', {
      id: p.id,
      version: next.version,
      manifestHash: oldManifest,
      idempotencyKey: randomUUID(),
    }),
    /whole roster preview/
  );
  await publish(f.admin, p.id);
  assert.equal((await detail(f.admin, p.id)).counts.active, 3);
});
test('BE12: cancellation only closes an input draft and list/detail counts stay identical for excluded inputs', async () => {
  const f = await fixture(2),
    p = await create(f, {
      exclusions: { dates: [day], weekdays: [], locked: false },
    }),
    ready = await preview(f.admin, p.id),
    list = (await get(f.admin, { view: 'plans' })) as RosterPage<RosterPlan>;
  assert.deepEqual(list.items[0]!.counts, ready.counts);
  assert.equal(list.items[0]!.canEdit, ready.canEdit);
  assert.equal(ready.canPublish, false);
  await command(f.admin, 'plan.cancel', {
    id: p.id,
    version: ready.version,
    reason: 'Close unused input',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await readDay(f.admin, f.people[0]!.id)).scheduleSource.status,
    'unassigned'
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
});
test('BE13: unlock does not release approved payroll protection on an otherwise unassigned date', async () => {
  const f = await fixture();
  await command(f.admin, 'day.lock', {
    personId: f.people[0]!.id,
    businessDate: day,
    version: 0,
    reason: 'Lock',
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'day.unlock', {
    personId: f.people[0]!.id,
    businessDate: day,
    version: 1,
    reason: 'Unlock',
    idempotencyKey: randomUUID(),
  });
  const payroll = await operationsCommand(f.admin, 'payroll.create', {
    personId: f.people[0]!.id,
    period: day.slice(0, 7),
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Reviewed synthetic payroll',
  });
  const p = await create(f),
    blocked = await preview(f.admin, p.id);
  assert.equal(blocked.counts.errors, 1);
  assert.ok(
    (await listItems(f.admin, p.id))[0]!.issues.some(
      (i) => i.code === 'payroll_frozen'
    )
  );
});
test('BE14: idempotency keys retain their full 120 character range and reject different payloads', async () => {
  const f = await fixture(),
    requestKey = 'r'.repeat(120),
    input = {
      name: 'Stable input',
      sourceKind: 'person',
      startOn: day,
      endOn: day,
      selection: { mode: 'explicit', personIds: [f.people[0]!.id] },
      exclusions: { dates: [], weekdays: [], locked: false },
      template: { kind: 'shift', shiftId: f.shift.id },
      reason: 'Replay fixture',
      idempotencyKey: requestKey,
    };
  const saved = (await command(
      f.admin,
      'plan.create',
      input
    )) as RosterMutationResult,
    replay = (await command(
      f.admin,
      'plan.create',
      input
    )) as RosterMutationResult;
  assert.equal(replay.id, saved.id);
  assert.equal(replay.replayed, true);
  assert.equal(
    (
      (await get(f.admin, {
        view: 'receipt',
        requestKey,
      })) as RosterMutationResult
    ).id,
    saved.id
  );
  await assert.rejects(
    command(f.admin, 'plan.create', { ...input, name: 'Different' }),
    /different request/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, f.company.id),
            eq(hrOperationReceipt.requestKey, requestKey)
          )
        )
    ).length,
    1
  );
});
test('BE15: database constraints reject non-boolean flags and fake materialized assignment links', async () => {
  const f = await fixture(),
    p = await create(f),
    [item] = await listItems(f.admin, p.id);
  const constraint = (e: unknown) => {
    let current = e as Error & { cause?: unknown };
    while (current) {
      if (/CHECK|FOREIGN KEY/.test(current.message)) return true;
      current = current.cause as typeof current;
    }
    return false;
  };
  await assert.rejects(
    db().run(
      sql`update hr_schedule_plan_item set excluded=2 where id=${item!.id}`
    ),
    constraint
  );
  await assert.rejects(
    db().run(
      sql`update hr_schedule_plan_item set assignment_id='fake' where id=${item!.id}`
    ),
    constraint
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrSchedulePlanItem)
        .where(eq(hrSchedulePlanItem.id, item!.id))
    )[0]!.assignmentId,
    null
  );
});
test('BE16: membership metadata changes invalidate captured publish guards until explicit re-preview, without expanding fixed dates', async () => {
  const f = await fixture(),
    t = await team(f),
    p = await create(f, { sourceKind: 'team', sourceId: t.id }),
    ready = await preview(f.admin, p.id);
  await command(f.admin, 'member.save', {
    id: t.members[0]!.id,
    version: 1,
    teamId: t.id,
    personId: f.people[0]!.id,
    startOn: '2035-01-01',
    endOn: null,
    status: 'active',
    reason: 'Changed audit version but same eligibility',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(f.admin, 'plan.publish', {
      id: p.id,
      version: ready.version,
      manifestHash: ready.manifestHash,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const same = await detail(f.admin, p.id);
  assert.equal(same.counts.personDays, 1);
  await command(f.admin, 'plan.preview', {
    id: p.id,
    version: same.version,
    restart: true,
    idempotencyKey: randomUUID(),
  });
  await publish(f.admin, p.id);
});
test('BE17: copied day patterns drive actual preview minutes rather than the target weekday in the original shift', async () => {
  const f = await fixture(),
    sourceDate = '2035-06-18',
    targetDate = '2035-06-19',
    custom = await shift(f.admin, {
      code: 'PATTERN',
      days: definition.days.map((d) => ({
        ...d,
        startMinute: d.weekday === 1 ? 480 : 600,
        endMinute: d.weekday === 1 ? 960 : 1080,
        breaks: [],
      })),
    }),
    source = await create(f, {
      startOn: sourceDate,
      endOn: sourceDate,
      template: { kind: 'shift', shiftId: custom.id },
    });
  await publish(f.admin, source.id);
  const copied = (await command(f.admin, 'plan.copy', {
    name: 'Pattern calculation',
    sourceKind: 'person',
    startOn: targetDate,
    endOn: targetDate,
    sourceStartOn: sourceDate,
    sourceEndOn: sourceDate,
    mode: 'day_pattern',
    missingSource: 'exclude',
    selection: { mode: 'explicit', personIds: [f.people[0]!.id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    reason: 'Keep source day clock intervals',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  await publish(f.admin, copied.id);
  const result = (await scheduleCommand(f.admin, 'preview', {
    personId: f.people[0]!.id,
    businessDate: targetDate,
    observed: [{ startMinute: 480, endMinute: 960 }],
    actualBreaks: [],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  })) as SchedulePreview;
  assert.equal(result.source.scheduleSource?.effectiveRule?.startMinute, 480);
  assert.equal(result.expectedMinutes, 480);
  assert.equal(result.buckets?.normalMinutes, 480);
  assert.equal(result.buckets?.unconfirmedEarlyMinutes, 0);
});
test('BE18: history uses real bounded pages and exact old snapshots remain reachable after withdrawal', async () => {
  const f = await fixture(),
    p = await create(f);
  await publish(f.admin, p.id);
  const input = {
      personId: f.people[0]!.id,
      businessDate: day,
      observed: [],
      actualBreaks: [],
      earlyOvertimeConfirmed: false,
      lateOvertimeConfirmed: false,
    },
    result = (await scheduleCommand(
      f.admin,
      'preview',
      input
    )) as SchedulePreview,
    source = result.source;
  const saved = Array.from({ length: 55 }, (_, i) => ({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.people[0]!.id,
    businessDate: day,
    lastDate: day,
    assignmentId: source.assignmentId!,
    shiftId: source.shiftId!,
    fingerprint: result.fingerprint,
    previewJson: JSON.stringify(result),
    createdBy: f.admin.userId,
    createdAt: 1000 + i,
  }));
  for (let n = 0; n < saved.length; n += 5)
    await db()
      .insert(hrScheduleSnapshot)
      .values(saved.slice(n, n + 5));
  const w = await withdraw(f, p.id);
  await publish(f.admin, w.id);
  const one = (await get(f.employee, {
      view: 'history',
      businessDate: day,
      page: 1,
      pageSize: 20,
    })) as RosterPage<{ id: string }>,
    three = (await get(f.employee, {
      view: 'history',
      businessDate: day,
      page: 3,
      pageSize: 20,
    })) as RosterPage<{ id: string }>;
  assert.equal(one.total, 55);
  assert.equal(one.items.length, 20);
  assert.equal(three.items.length, 15);
  assert.equal(
    new Set([...one.items, ...three.items].map((i) => i.id)).size,
    35
  );
  assert.equal(
    (await readDay(f.employee, f.people[0]!.id)).latestSnapshotId,
    saved.at(-1)!.id
  );
  const { getScheduling } = await import('../src/modules/hr/scheduling'),
    exact = (await getScheduling(f.employee, {
      view: 'snapshots',
      id: saved[0]!.id,
    })) as SchedulePage<ScheduleSnapshot>;
  assert.equal(exact.items[0]!.id, saved[0]!.id);
  assert.equal(
    exact.items[0]!.preview.source.assignmentId,
    source.assignmentId
  );
});
test('BE19: same-source late approved payroll guard rolls back all materialized targets and the receipt', async () => {
  const f = await fixture(3),
    p = await create(f),
    ready = await preview(f.admin, p.id),
    q = db(),
    original = q.batch.bind(q),
    requestKey = randomUUID();
  let injected = false;
  q.batch = async (statements: any[]) => {
    if (!injected) {
      injected = true;
      const payroll = await operationsCommand(f.admin, 'payroll.create', {
        personId: f.people[2]!.id,
        period: day.slice(0, 7),
        grossCents: 10000,
        idempotencyKey: randomUUID(),
      });
      await operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
        id: payroll.id,
        version: 1,
        ruleReviewNote: 'Synthetic late approval',
      });
    }
    return original(statements);
  };
  try {
    await assert.rejects(
      command(f.admin, 'plan.publish', {
        id: p.id,
        version: ready.version,
        manifestHash: ready.manifestHash,
        idempotencyKey: requestKey,
      })
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrScheduleAssignment)
        .where(eq(hrScheduleAssignment.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal((await detail(f.admin, p.id)).status, 'draft');
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, f.company.id),
            eq(hrOperationReceipt.requestKey, requestKey)
          )
        )
    ).length,
    0
  );
});
test('BE20: literal search and strict payload bounds cannot turn candidate selection into a wildcard or extra-field command', async () => {
  const f = await fixture(2);
  assert.equal(
    (
      (await get(f.admin, {
        view: 'candidates',
        sourceKind: 'person',
        startOn: day,
        endOn: day,
        search: '%',
      })) as RosterPage<RosterCandidate>
    ).total,
    0
  );
  await assert.rejects(
    get(f.admin, {
      view: 'candidates',
      sourceKind: 'person',
      startOn: day,
      endOn: day,
      search: '汉'.repeat(54),
    })
  );
  await assert.rejects(
    command(f.admin, 'day.lock', {
      personId: f.people[0]!.id,
      businessDate: day,
      version: 0,
      reason: 'Strict schema',
      idempotencyKey: randomUUID(),
      bypassProtection: true,
    })
  );
  assert.equal((await readDay(f.admin, f.people[0]!.id)).dayControl.version, 0);
});

test('BE21: candidate SQL pages before loading windows and bounded all-matching capture applies exclusions before its 1000-person limit', async () => {
  const f = await fixture(),
    t = await team(f),
    extra = Array.from({ length: 1001 }, () => randomUUID());
  await db()
    .run(sql`insert into hr_person (id,company_id,full_name,status,created_by,created_at,updated_at)
    select value,${f.company.id},'Synthetic bounded roster candidate','active',${f.admin.userId},1,1 from json_each(${JSON.stringify(extra)})`);
  const request = {
    view: 'candidates',
    sourceKind: 'person',
    startOn: day,
    endOn: day,
    page: 21,
    pageSize: 50,
  };
  const page = (await get(f.admin, request)) as RosterPage<RosterCandidate>;
  assert.equal(page.total, 1002);
  assert.equal(page.items.length, 2);
  const teamPage = (await get(f.admin, {
    ...request,
    sourceKind: 'team',
    sourceId: t.id,
    page: 1,
  })) as RosterPage<RosterCandidate>;
  assert.equal(teamPage.total, 1);
  assert.equal(teamPage.items[0]!.id, f.people[0]!.id);
  assert.equal(
    (
      (await get(f.admin, {
        ...request,
        sourceKind: 'team',
        sourceId: t.id,
        page: 2,
      })) as RosterPage<RosterCandidate>
    ).items.length,
    0
  );
  await assert.rejects(
    create(f, {
      selection: { mode: 'all_matching', search: '', excludedPersonIds: [] },
    }),
    /1000/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrSchedulePlan)
        .where(eq(hrSchedulePlan.companyId, f.company.id))
    ).length,
    0
  );
  const plan = await create(f, {
    selection: {
      mode: 'all_matching',
      search: '',
      excludedPersonIds: extra.slice(0, 2),
    },
  });
  assert.equal((await detail(f.admin, plan.id)).counts.people, 1000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrSchedulePlanItem)
        .where(
          and(
            eq(hrSchedulePlanItem.planId, plan.id),
            sql`${hrSchedulePlanItem.personId} in(select value from json_each(${JSON.stringify(extra.slice(0, 2))}))`
          )
        )
    ).length,
    0
  );
});

test('roster publication fails closed for future business-date leave evidence, including a preview-to-publish race', async () => {
  const f = await fixture(2),
    personId = f.people[0]!.id;
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  const { hrLeaveSegment } =
    await import('../src/config/db/hr-leave-management-schema');
  const id = randomUUID(),
    segmentId = randomUUID();
  const p = await create(f),
    ready = await preview(f.admin, p.id);
  assert.equal(ready.counts.errors, 0);
  await db().run(sql.raw('PRAGMA ignore_check_constraints = ON'));
  try {
    await db()
      .insert(hrLeaveRequest)
      .values({
        id,
        companyId: f.company.id,
        personId,
        userId: f.admin.userId,
        leaveType: 'unpaid',
        startOn: day,
        endOn: day,
        reason: 'Synthetic future roster leave',
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      });
    await db()
      .insert(hrLeaveSegment)
      .values({
        id: segmentId,
        companyId: f.company.id,
        requestId: id,
        date: addDay(day),
        businessDate: day,
        startMinute: 0,
        endMinute: 60,
        chargeMinutes: 60,
      });
    await assert.rejects(
      command(f.admin, 'plan.publish', {
        id: p.id,
        version: ready.version,
        manifestHash: ready.manifestHash!,
        idempotencyKey: randomUUID(),
      })
    );
    const blockedPlan = await create(f),
      blocked = await preview(f.admin, blockedPlan.id);
    assert.equal(blocked.counts.errors, 1);
    assert.ok(
      (await listItems(f.admin, blockedPlan.id)).some((item) =>
        item.issues.some((i) => i.code === 'roster_leave_protected')
      )
    );
    const { protections, protectionGuards } =
      await import('../src/modules/hr/roster/protection');
    const { atomic } = await import('../src/core/db/atomic');
    await assert.rejects(
      atomic(() =>
        protectionGuards(f.admin, [{ personId, businessDate: day }])
      ),
      /schedule-based leave/
    );
    const protectedDays = await protections(f.admin, [
      { personId, businessDate: day },
      { personId, businessDate: addDay(day) },
      { personId, businessDate: addDay(day, 2) },
    ]);
    assert.equal(
      [...protectedDays.values()].filter((issues) =>
        issues.some((i) => i.code === 'roster_leave_protected')
      ).length,
      2
    );
    const other = await protections(f.admin, [
      { personId: f.people[1]!.id, businessDate: day },
    ]);
    assert.ok(
      ![...other.values()]
        .flat()
        .some((i) => i.code === 'roster_leave_protected')
    );
    await db()
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, id));
    await assert.rejects(
      atomic(() =>
        protectionGuards(f.admin, [{ personId, businessDate: day }])
      ),
      /schedule-based leave/
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: null })
      .where(eq(hrLeaveSegment.id, segmentId));
    await atomic(() =>
      protectionGuards(f.admin, [{ personId, businessDate: day }])
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: day })
      .where(eq(hrLeaveSegment.id, segmentId));
    await db()
      .update(hrLeaveRequest)
      .set({ status: 'cancelled' })
      .where(eq(hrLeaveRequest.id, id));
    await atomic(() =>
      protectionGuards(f.admin, [{ personId, businessDate: day }])
    );
    const cleared = await protections(f.admin, [
      { personId, businessDate: day },
    ]);
    assert.ok(
      ![...cleared.values()]
        .flat()
        .some((i) => i.code === 'roster_leave_protected')
    );
  } finally {
    await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, segmentId));
    await db().delete(hrLeaveRequest).where(eq(hrLeaveRequest.id, id));
    await db().run(sql.raw('PRAGMA ignore_check_constraints = OFF'));
  }
});
