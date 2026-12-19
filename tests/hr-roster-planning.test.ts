import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  PlanningForecast,
  PlanningPublishedRun,
  PlanningRun,
} from '../src/config/hr/roster-planning';
import type { WorkLimitMutationResult } from '../src/config/hr/work-limits';
import {
  coreCommand,
  create,
  day,
  db,
  fixture,
  measured,
  operationsCommand,
  publish,
  command as rosterCommand,
  get as rosterGet,
  shift,
  type Fixture,
} from './helpers/hr-roster-fixture';

const { rosterPlanningCommand: command, getRosterPlanning: get } =
  await import('../src/modules/hr/roster-planning');
const { hrPlanningRun: runs, hrPlanningQualification: qualifications } =
  await import('../src/config/db/hr-roster-planning-schema');
const { hrScheduleAssignment: assignments } =
  await import('../src/config/db/hr-scheduling-schema');
const { hrOperationReceipt: receipts } =
  await import('../src/config/db/hr-operations-schema');
const { hrSchedulePlan: plans } =
  await import('../src/config/db/hr-roster-schema');
const { hrLeaveRequest: leaves } =
  await import('../src/config/db/hr-leave-schema');
const { hrLeaveSegment } =
  await import('../src/config/db/hr-leave-management-schema');
const { preparePlanningSources } =
  await import('../src/modules/hr/roster-planning/sources');
const { atomic } = await import('../src/core/db/atomic');
const { workLimitCommand } = await import('../src/modules/hr/work-limits');

async function setup(n = 2) {
  const f = await fixture(n),
    skill = await command(f.admin, 'skill.save', {
      code: 'SKILL',
      name: 'Explicit synthetic skill',
      status: 'active',
      idempotencyKey: randomUUID(),
    });
  const qs = [];
  for (const p of f.people)
    qs.push(
      await command(f.admin, 'qualification.save', {
        personId: p.id,
        skillId: skill.id,
        startOn: '2035-01-01',
        endOn: '2035-12-31',
        reason: 'Synthetic skill confirmed by HR',
        idempotencyKey: randomUUID(),
      })
    );
  const profile = await command(f.admin, 'profile.save', {
    name: 'Explicit synthetic constraints',
    definition: {
      minRestMinutes: 600,
      maxConsecutiveDays: 6,
      maxNetMinutesPerDay: 600,
      maxNetMinutesPerWeek: 3000,
      maxNetMinutesPerMonth: null,
      weekStartsOn: 1,
      applicabilityNote: 'Synthetic company policy, no statutory claim',
    },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'profile.publish', {
    id: profile.id,
    version: 1,
    expectedLatestPublishedId: null,
    idempotencyKey: randomUUID(),
  });
  return { ...f, skill, qs, profile };
}
type F = Awaited<ReturnType<typeof setup>>;
async function make(f: F, changes: Record<string, unknown> = {}) {
  return command(f.admin, 'run.create', {
    name: 'Synthetic planning suggestion',
    startOn: day,
    endOn: day,
    profileId: f.profile.id,
    selection: { mode: 'explicit', personIds: f.people.map((p) => p.id) },
    demands: [
      {
        id: randomUUID(),
        businessDate: day,
        siteId: f.site.id,
        shiftId: f.shift.id,
        requiredSkillIds: [f.skill.id],
        headcount: f.people.length,
      },
    ],
    reason: 'Synthetic request',
    idempotencyKey: randomUUID(),
    ...changes,
  });
}
const detail = async (f: F, id: string) =>
  (await get(f.admin, { view: 'run', id })) as PlanningRun;
async function generated(f: F, id: string) {
  const before = await detail(f, id);
  await command(f.admin, 'run.generate', {
    id,
    version: before.version,
    idempotencyKey: randomUUID(),
  });
  return detail(f, id);
}
async function reviewed(f: F, id: string) {
  const r = await generated(f, id);
  assert.equal(r.outcome, 'feasible');
  await command(f.admin, 'run.review', {
    id,
    version: r.version,
    manifestHash: r.manifestHash,
    reason: 'Explicit review of full suggestion',
    idempotencyKey: randomUUID(),
  });
  return detail(f, id);
}
test('PS01 real generate-review-publish retains one C2 plan and replay; forecast stays separate from actual', async () => {
  const f = await setup(),
    made = await make(f),
    r = await reviewed(f, made.id),
    request = {
      id: r.id,
      version: r.version,
      manifestHash: r.manifestHash,
      idempotencyKey: randomUUID(),
    };
  const first = await measured('planning-publish', () =>
      command(f.admin, 'run.publish', request)
    ),
    again = await command(f.admin, 'run.publish', request);
  assert.deepEqual(first, again);
  assert.equal((await detail(f, r.id)).status, 'published');
  const rows = await db()
    .select()
    .from(assignments)
    .where(eq(assignments.companyId, f.company.id));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r: any) => r.originPlanItemId));
  const current = (await get(f.employee, {
    view: 'forecast',
    startOn: day,
    endOn: day,
  })) as PlanningForecast;
  assert.equal(current.plannedNetMinutes, 480);
  assert.equal(current.plannedOvertime, 'not_inferred');
  assert.equal(current.actualUsage.status, 'not_configured');
  const history = (await get(f.employee, {
    view: 'publishedRun',
    id: r.id,
  })) as PlanningPublishedRun;
  assert.equal(history.choices.length, 1);
  assert.equal(history.forecast.plannedNetMinutes, 480);
  assert.equal(history.forecast.sourceCurrent, true);
  assert.equal(history.canOpenPlan, false);
  assert.ok(
    !JSON.stringify(history).includes('Synthetic skill confirmed by HR')
  );
  assert.equal(
    (
      await db()
        .select()
        .from(receipts)
        .where(eq(receipts.requestKey, request.idempotencyKey))
    ).length,
    1
  );
});
test('PS02 generated C2 plans cannot bypass review through any ordinary mutation', async () => {
  const f = await setup(1),
    r = await generated(f, (await make(f)).id);
  const [p] = await db().select().from(plans).where(eq(plans.id, r.planId!));
  for (const action of [
    'plan.update',
    'plan.preview',
    'plan.publish',
    'plan.cancel',
  ])
    await assert.rejects(
      rosterCommand(f.admin, action, {
        id: p.id,
        version: p.version,
        idempotencyKey: randomUUID(),
        ...(action === 'plan.publish' ? { manifestHash: p.manifestHash } : {}),
        ...(action === 'plan.cancel' ? { reason: 'Attempt bypass' } : {}),
      }),
      /managed by its planning run/
    );
  assert.equal(
    (
      await db()
        .select()
        .from(assignments)
        .where(eq(assignments.companyId, f.company.id))
    ).length,
    0
  );
});
test('PS03 skill revocation after review makes the exact source stale and leaves no schedule/receipt', async () => {
  const f = await setup(1),
    r = await reviewed(f, (await make(f)).id),
    key = randomUUID();
  await command(f.admin, 'qualification.revoke', {
    id: f.qs[0].id,
    version: 1,
    reason: 'Synthetic qualification withdrawn',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(f.admin, 'run.publish', {
      id: r.id,
      version: r.version,
      manifestHash: r.manifestHash,
      idempotencyKey: key,
    }),
    /changed/
  );
  assert.equal((await detail(f, r.id)).canPublish, false);
  assert.equal(
    (await db().select().from(receipts).where(eq(receipts.requestKey, key)))
      .length,
    0
  );
});
test('PS04 a new approved leave phantom invalidates the reviewed problem and full regeneration proves no solution', async () => {
  const f = await setup(1),
    r = await reviewed(f, (await make(f)).id),
    at = Date.now();
  await db().insert(leaves).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.people[0].id,
    userId: f.employee.userId,
    leaveType: 'annual',
    startOn: day,
    endOn: day,
    reason: 'Private synthetic leave',
    status: 'approved',
    createdAt: at,
    updatedAt: at,
  });
  await assert.rejects(
    command(f.admin, 'run.publish', {
      id: r.id,
      version: r.version,
      manifestHash: r.manifestHash,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const next = await generated(f, r.id);
  assert.equal(next.outcome, 'infeasible');
  assert.equal(next.canPublish, false);
  assert.equal(next.planId, null);
  assert.ok(next.issues.some((i) => i.code === 'approved_leave'));
});
test('planning finds out-of-range orphan segments and invalidates a changed source', async () => {
  const f = await setup(1),
    at = Date.now(),
    requestId = randomUUID();
  await db().insert(leaves).values({
    id: requestId,
    companyId: f.company.id,
    personId: f.people[0].id,
    userId: f.employee.userId,
    leaveType: 'annual',
    startOn: '2035-05-01',
    endOn: '2035-05-01',
    reason: 'Synthetic historical record',
    status: 'approved',
    createdAt: at,
    updatedAt: at,
  });
  const segmentId = randomUUID();
  await db().insert(hrLeaveSegment).values({
    id: segmentId,
    companyId: f.company.id,
    requestId,
    date: day,
    startMinute: 540,
    endMinute: 600,
    chargeMinutes: 60,
  });
  const sources = await preparePlanningSources(f.admin, {
    personIds: [f.people[0].id],
    startOn: day,
    endOn: day,
    demands: [],
    profile: null,
  });
  assert.ok(
    sources.snapshot.kernel.people[0].unknownDates.some(
      (v) => v.date === day && v.codes.includes('leave_source_incomplete')
    )
  );
  await atomic(() => sources.guards());
  const run = await generated(f, (await make(f)).id);
  assert.equal(run.canPublish, false);
  await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, segmentId));
  await assert.rejects(() => atomic(() => sources.guards()), /changed/i);
});
test('planning uses actual managed leave intervals and marks partial loss unknown', async () => {
  const f = await setup(1);
  const { leaveManagementCommand } =
    await import('../src/modules/hr/leave-management');
  const { leaveCommand } = await import('../src/modules/hr/leave');
  const workflow = await leaveManagementCommand(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [{ name: 'HR', mode: 'any', approvers: { kind: 'hr' } }],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'workflow.publish', {
    id: workflow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const policy = await leaveManagementCommand(f.admin, 'policy.save', {
    definition: {
      code: 'PLAN',
      name: 'Synthetic',
      leaveType: 'annual',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5, 6, 7],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: true,
      allowedUnits: ['day'],
    },
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const leave = await leaveCommand(f.employee, 'submit', {
    leaveType: 'annual',
    policyId: policy.id,
    startOn: '2035-06-14',
    endOn: day,
    reason: 'Synthetic leave',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.admin, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Confirmed',
  });
  const input = {
    personIds: [f.people[0].id],
    startOn: day,
    endOn: day,
    demands: [],
    profile: null,
  };
  const before = await preparePlanningSources(f.admin, input);
  assert.ok(
    before.snapshot.kernel.absences.some(
      (a) =>
        a.id === leave.id &&
        a.date === day &&
        a.startMinute === 540 &&
        a.endMinute === 1020
    )
  );
  await atomic(() => before.guards());
  // Synthetic future representation: actual segment can be outside the
  // business-date range; current public leave creation cannot do this yet.
  await db()
    .update(leaves)
    .set({ startOn: '2035-05-01', endOn: '2035-05-01' })
    .where(eq(leaves.id, leave.id));
  const outlying = await preparePlanningSources(f.admin, input);
  assert.ok(
    outlying.snapshot.kernel.absences.some(
      (a) => a.id === leave.id && a.date === day && a.startMinute === 540
    )
  );
  await atomic(() => outlying.guards());
  await db()
    .update(leaves)
    .set({ startOn: '2035-06-14', endOn: day })
    .where(eq(leaves.id, leave.id));
  await db()
    .delete(hrLeaveSegment)
    .where(
      and(eq(hrLeaveSegment.requestId, leave.id), eq(hrLeaveSegment.date, day))
    );
  await assert.rejects(() => atomic(() => before.guards()), /changed/i);
  const after = await preparePlanningSources(f.admin, input);
  assert.ok(
    after.snapshot.kernel.people[0].unknownDates.some(
      (d) => d.date === day && d.codes.includes('leave_source_incomplete')
    )
  );
  const run = await generated(f, (await make(f)).id);
  assert.equal(run.canPublish, false);
});
test('PS05 manual occupied unknown-site source and explicit day lock cannot be overwritten', async () => {
  const f = await setup(1),
    manual = await create(f);
  await publish(f.admin, manual.id);
  const r = await generated(f, (await make(f)).id);
  assert.equal(r.outcome, 'infeasible');
  assert.equal(r.canReview, false);
  const [original] = await db()
    .select()
    .from(assignments)
    .where(eq(assignments.companyId, f.company.id));
  assert.equal(original.status, 'active');
  const g = await setup(1);
  await rosterCommand(g.admin, 'day.lock', {
    personId: g.people[0].id,
    businessDate: day,
    version: 0,
    reason: 'Human reserved this day',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await generated(g, (await make(g)).id)).outcome, 'infeasible');
});
test('PS06 cross-company demand and non-manager writes are rejected without widening membership', async () => {
  const f = await setup(1),
    other = await setup(1),
    r = await make(f, {
      demands: [
        {
          id: randomUUID(),
          businessDate: day,
          siteId: other.site.id,
          shiftId: f.shift.id,
          requiredSkillIds: [f.skill.id],
          headcount: 1,
        },
      ],
    });
  await assert.rejects(generated(f, r.id), /unavailable/);
  await assert.rejects(
    get(other.admin, { view: 'run', id: r.id }),
    /not found/
  );
  // Role checks run against a valid same-company run so the only reason a
  // non-manager write can fail is the schedule.manage permission.
  const valid = await make(f);
  const denied = { status: 403, message: /schedule\.manage/ };
  for (const ctx of [f.employee, f.foreman, f.finance]) {
    await assert.rejects(
      command(ctx, 'run.generate', {
        id: valid.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
      denied
    );
    await assert.rejects(
      command(ctx, 'run.cancel', {
        id: valid.id,
        version: 1,
        reason: 'Synthetic non-manager cancel',
        idempotencyKey: randomUUID(),
      }),
      denied
    );
    await assert.rejects(
      command(ctx, 'skill.save', {
        code: `X${randomUUID().slice(0, 6)}`,
        name: 'Non-manager synthetic skill',
        status: 'active',
        idempotencyKey: randomUUID(),
      }),
      denied
    );
  }
  const untouched = await detail(f, valid.id);
  assert.equal(untouched.version, 1);
  assert.equal(untouched.status, 'draft');
  assert.equal((await generated(f, valid.id)).outcome, 'feasible');
});
test('PS07 full all-matching selection is fixed across pages and 101 people is rejected without truncation', async () => {
  const f = await setup(26),
    r = await make(f, {
      selection: { mode: 'all_matching', search: '', excludedPersonIds: [] },
    });
  assert.equal((await detail(f, r.id)).peopleCount, 26);
  const oversized = await fixture(101);
  const p = await command(oversized.admin, 'profile.save', {
    name: 'Synthetic',
    definition: {
      minRestMinutes: 0,
      maxConsecutiveDays: null,
      maxNetMinutesPerDay: null,
      maxNetMinutesPerWeek: null,
      maxNetMinutesPerMonth: null,
      weekStartsOn: 1,
      applicabilityNote: 'Explicit synthetic',
    },
    idempotencyKey: randomUUID(),
  });
  await command(oversized.admin, 'profile.publish', {
    id: p.id,
    version: 1,
    expectedLatestPublishedId: null,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(oversized.admin, 'run.create', {
      name: 'Too large',
      startOn: day,
      endOn: day,
      profileId: p.id,
      selection: { mode: 'all_matching', search: '', excludedPersonIds: [] },
      demands: [
        {
          id: randomUUID(),
          businessDate: day,
          siteId: oversized.site.id,
          shiftId: oversized.shift.id,
          requiredSkillIds: [],
          headcount: 1,
        },
      ],
      reason: 'Should not truncate',
      idempotencyKey: randomUUID(),
    }),
    /1 to 100/
  );
});
test('PS08 failed final atomic guard leaves no partial C2 assignments or publication receipt', async () => {
  const f = await setup(3),
    r = await reviewed(f, (await make(f)).id),
    q = db(),
    original = q.batch,
    key = randomUUID();
  let injected = false;
  q.batch = async function (statements: any[]) {
    const writes = statements.some((s) => {
      try {
        return /insert into "hr_operation_receipt"/i.test(s.toSQL().sql);
      } catch {
        return false;
      }
    });
    if (!injected && writes) {
      injected = true;
      await rosterCommand(f.admin, 'day.lock', {
        personId: f.people.at(-1)!.id,
        businessDate: day,
        version: 0,
        reason: 'Injected final scope guard conflict',
        idempotencyKey: randomUUID(),
      });
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      command(f.admin, 'run.publish', {
        id: r.id,
        version: r.version,
        manifestHash: r.manifestHash,
        idempotencyKey: key,
      })
    );
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  assert.equal(
    (
      await db()
        .select()
        .from(assignments)
        .where(eq(assignments.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (await db().select().from(receipts).where(eq(receipts.requestKey, key)))
      .length,
    0
  );
  assert.equal(
    (await db().select().from(runs).where(eq(runs.id, r.id)))[0].status,
    'reviewed'
  );
});

test('PS09 actual usage remains a separate current reference; private other-site work is withheld from the foreman', async () => {
  const f = await setup(1),
    r = await reviewed(f, (await make(f)).id);
  await command(f.admin, 'run.publish', {
    id: r.id,
    version: r.version,
    manifestHash: r.manifestHash,
    idempotencyKey: randomUUID(),
  });
  const policy = (await workLimitCommand(f.admin, 'policy.save', {
    name: 'Explicit actual reference',
    definition: {
      enforcementStage: 'save',
      weekStartsOn: 1,
      rules: [
        {
          window: 'day',
          metric: 'work_minutes',
          maxMinutes: 1000,
          mode: 'warn',
        },
      ],
    },
    idempotencyKey: randomUUID(),
  })) as WorkLimitMutationResult;
  await workLimitCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    expectedCurrentId: null,
    idempotencyKey: randomUUID(),
  });
  const otherSite = await coreCommand(f.admin, 'site.save', {
    name: 'Private other worksite',
  });
  await coreCommand(f.admin, 'assignment.save', {
    personId: f.people[0].id,
    siteId: otherSite.id,
    startOn: '2035-01-01',
  });
  await operationsCommand(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: otherSite.id,
    date: day,
    normalMinutes: 60,
    otMinutes: 0,
    idempotencyKey: randomUUID(),
  });
  const mine = (await get(f.employee, {
    view: 'publishedRun',
    id: r.id,
  })) as PlanningPublishedRun;
  assert.equal(mine.forecast.plannedNetMinutes, 480);
  assert.equal(mine.forecast.sourceCurrent, true);
  assert.equal(mine.forecast.actualUsage.status, 'available');
  assert.equal(mine.forecast.actualUsage.windows[0].actualMinutes, 60);
  assert.ok(mine.forecast.actualUsage.observedAt >= mine.publishedAt);
  const manager = (await get(f.foreman, {
    view: 'forecast',
    personId: f.people[0].id,
    startOn: day,
    endOn: day,
  })) as PlanningForecast;
  assert.equal(manager.plannedNetMinutes, 480);
  assert.equal(manager.actualUsage.status, 'withheld');
  assert.deepEqual(manager.actualUsage.windows, []);
});
test('PS10 published historical forecast survives an explicit C2 withdrawal without inventing current assignments', async () => {
  const f = await setup(1),
    r = await reviewed(f, (await make(f)).id);
  await command(f.admin, 'run.publish', {
    id: r.id,
    version: r.version,
    manifestHash: r.manifestHash,
    idempotencyKey: randomUUID(),
  });
  const withdrawal = (await rosterCommand(f.admin, 'plan.withdraw', {
    name: 'Explicit withdrawal',
    sourcePlanId: r.planId,
    startOn: day,
    endOn: day,
    selection: { mode: 'explicit', personIds: [f.people[0].id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    reason: 'Synthetic explicit removal',
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await publish(f.admin, withdrawal.id);
  const history = (await get(f.employee, {
      view: 'publishedRun',
      id: r.id,
    })) as PlanningPublishedRun,
    current = (await get(f.employee, {
      view: 'forecast',
      startOn: day,
      endOn: day,
    })) as PlanningForecast;
  assert.equal(history.forecast.plannedNetMinutes, 480);
  assert.equal(history.forecast.sourceCurrent, false);
  assert.equal(history.choices[0].currentLifecycle, 'withdrawn');
  assert.equal(history.choices[0].currentlySelected, false);
  assert.equal(current.plannedNetMinutes, 0);
});
test('PS11 historical overnight scope requires the original site on both dates, not a different next-day site', async () => {
  const f = await setup(1),
    night = await shift(f.admin, {
      code: 'NIGHT',
      days: Array.from({ length: 7 }, (_, i) => ({
        weekday: i + 1,
        dayType: 'work' as const,
        startMinute: 1320,
        endMinute: 1800,
        breaks: [],
      })),
    }),
    demand = {
      id: randomUUID(),
      businessDate: day,
      siteId: f.site.id,
      shiftId: night.id,
      requiredSkillIds: [f.skill.id],
      headcount: 1,
    },
    r = await reviewed(f, (await make(f, { demands: [demand] })).id);
  await command(f.admin, 'run.publish', {
    id: r.id,
    version: r.version,
    manifestHash: r.manifestHash,
    idempotencyKey: randomUUID(),
  });
  const published = (await get(f.foreman, {
    view: 'publishedRun',
    id: r.id,
    personId: f.people[0].id,
  })) as PlanningPublishedRun;
  await coreCommand(f.admin, 'assignment.save', {
    id: f.people[0].assignmentId,
    version: 1,
    personId: f.people[0].id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2035-01-01',
    endOn: day,
  });
  const b = await coreCommand(f.admin, 'site.save', {
    name: 'Different next-day site',
  });
  await coreCommand(f.admin, 'assignment.save', {
    personId: f.people[0].id,
    siteId: b.id,
    foremanUserId: f.foreman.userId,
    startOn: day,
  });
  await assert.rejects(
    get(f.foreman, {
      view: 'publishedRun',
      id: r.id,
      personId: f.people[0].id,
    }),
    /not found|scope/
  );
  const list = (await get(f.foreman, {
    view: 'publishedRuns',
    personId: f.people[0].id,
    startOn: day,
    endOn: day,
  })) as { total: number };
  assert.equal(list.total, 0);
  const exactSource = {
    view: 'source',
    recordType: 'plan_item',
    id: published.choices[0].planItemId,
    personId: f.people[0].id,
    businessDate: day,
  };
  await assert.rejects(rosterGet(f.foreman, exactSource), /not found|scope/);
  await assert.rejects(
    rosterGet(f.foreman, {
      view: 'day',
      personId: f.people[0].id,
      businessDate: day,
    }),
    /not found|scope/
  );
  const employeeSource = (await rosterGet(f.employee, exactSource)) as {
    source: { plannedSiteId?: string | null; planningRunId?: string | null };
  };
  assert.equal(employeeSource.source.plannedSiteId, f.site.id);
  assert.equal(employeeSource.source.planningRunId, r.id);
  assert.equal(
    (
      (await get(f.employee, {
        view: 'publishedRun',
        id: r.id,
      })) as PlanningPublishedRun
    ).forecast.plannedNetMinutes,
    120
  );
});
test('PS12 simultaneous reviewed runs cannot both occupy the same person and date', async () => {
  const f = await setup(1),
    a = await reviewed(f, (await make(f)).id),
    b = await reviewed(f, (await make(f)).id),
    results = await Promise.allSettled(
      [a, b].map((r) =>
        command(f.admin, 'run.publish', {
          id: r.id,
          version: r.version,
          manifestHash: r.manifestHash,
          idempotencyKey: randomUUID(),
        })
      )
    );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(assignments)
        .where(eq(assignments.companyId, f.company.id))
    ).length,
    1
  );
});

test('PS13 failed skill eligibility has stable bilingual manager diagnostics without exposing candidate reasons to readers', async () => {
  const f = await setup(1);
  await command(f.admin, 'qualification.revoke', {
    id: f.qs[0].id,
    version: 1,
    reason: 'Synthetic revoked qualification',
    idempotencyKey: randomUUID(),
  });
  const r = await generated(f, (await make(f)).id);
  assert.equal(r.outcome, 'infeasible');
  assert.equal(r.planId, null);
  const issue = r.issues.find((i) => i.code === 'skill_unavailable');
  assert.ok(issue?.demandId);
  const { localizeHrError } =
    await import('../src/server/hr/error-localization');
  assert.equal(localizeHrError(new Error(issue.message), 'en'), issue.message);
  assert.match(localizeHrError(new Error(issue.message), 'zh'), /技能资格/);
  const { planningRejectionMessages } =
    await import('../src/modules/hr/roster-planning/diagnostics');
  for (const message of Object.values(planningRejectionMessages)) {
    assert.equal(localizeHrError(new Error(message), 'en'), message);
    assert.notEqual(localizeHrError(new Error(message), 'zh'), message);
  }
  for (const ctx of [f.employee, f.foreman, f.finance])
    await assert.rejects(get(ctx, { view: 'run', id: r.id }));
  const mine = (await get(f.employee, {
    view: 'forecast',
    startOn: day,
    endOn: day,
  })) as PlanningForecast;
  assert.deepEqual(mine.issues, []);
  assert.ok(!JSON.stringify(mine).includes('skill_unavailable'));
  await assert.rejects(
    command(f.admin, 'run.review', {
      id: r.id,
      version: r.version,
      manifestHash: r.manifestHash,
      reason: 'Must not adopt a failed suggestion',
      idempotencyKey: randomUUID(),
    })
  );
});

test('PS14 combined search failure explains minimum rest without treating rejected choices as employee counts or publishing a partial plan', async () => {
  const f = await setup(1),
    p = await command(f.admin, 'profile.save', {
      name: 'Explicit longer rest',
      definition: {
        minRestMinutes: 1000,
        maxConsecutiveDays: 6,
        maxNetMinutesPerDay: 600,
        maxNetMinutesPerWeek: 3000,
        maxNetMinutesPerMonth: null,
        weekStartsOn: 1,
        applicabilityNote: 'Synthetic test policy',
      },
      idempotencyKey: randomUUID(),
    });
  await command(f.admin, 'profile.publish', {
    id: p.id,
    version: 1,
    expectedLatestPublishedId: null,
    idempotencyKey: randomUUID(),
  });
  const r = await generated(
    f,
    (
      await make(f, {
        profileId: p.id,
        endOn: '2035-06-16',
        demands: [day, '2035-06-16'].map((businessDate) => ({
          id: randomUUID(),
          businessDate,
          siteId: f.site.id,
          shiftId: f.shift.id,
          requiredSkillIds: [f.skill.id],
          headcount: 1,
        })),
      })
    ).id
  );
  assert.equal(r.outcome, 'infeasible');
  assert.equal(r.planId, null);
  const issue = r.issues.find((i) => i.code === 'minimum_rest');
  assert.ok(issue);
  assert.equal(issue.personId, null);
  assert.equal(issue.demandId, null);
  assert.ok(!('people' in issue));
  assert.equal(r.canReview, false);
  assert.equal(r.canPublish, false);
  assert.equal(
    (
      await db()
        .select()
        .from(assignments)
        .where(eq(assignments.companyId, f.company.id))
    ).length,
    0
  );
});

test(
  'PS15 fixed public search budget persists search_exhausted rather than claiming infeasibility or publishing a partial suggestion',
  { timeout: 180000 },
  async () => {
    const f = await setup(10),
      p = await command(f.admin, 'profile.save', {
        name: 'Explicit one-duty-per-month test constraint',
        definition: {
          minRestMinutes: 0,
          maxConsecutiveDays: null,
          maxNetMinutesPerDay: 480,
          maxNetMinutesPerWeek: null,
          maxNetMinutesPerMonth: 480,
          weekStartsOn: 1,
          applicabilityNote:
            'Synthetic finite search budget case, not a statutory limit',
        },
        idempotencyKey: randomUUID(),
      });
    await command(f.admin, 'profile.publish', {
      id: p.id,
      version: 1,
      expectedLatestPublishedId: null,
      idempotencyKey: randomUUID(),
    });
    const r = await generated(
      f,
      (
        await make(f, {
          profileId: p.id,
          endOn: '2035-06-25',
          demands: Array.from({ length: 11 }, (_, i) => ({
            id: `bounded-demand-${String(i).padStart(2, '0')}`,
            businessDate: `2035-06-${15 + i}`,
            siteId: f.site.id,
            shiftId: f.shift.id,
            requiredSkillIds: [f.skill.id],
            headcount: 1,
          })),
        })
      ).id
    );
    assert.equal(r.outcome, 'search_exhausted');
    assert.ok(
      r.issues.some(
        (i) =>
          i.code === 'search_exhausted' &&
          /not proof of infeasibility/.test(i.message)
      )
    );
    assert.ok(!r.issues.some((i) => i.code === 'infeasible'));
    assert.equal(r.planId, null);
    assert.equal(r.canReview, false);
    assert.equal(r.canPublish, false);
    assert.ok(r.searchNodes >= 100000 || r.domainChecks >= 2000000);
    assert.equal(
      (
        await db()
          .select()
          .from(assignments)
          .where(eq(assignments.companyId, f.company.id))
      ).length,
      0
    );
    await assert.rejects(
      command(f.admin, 'run.review', {
        id: r.id,
        version: r.version,
        manifestHash: r.manifestHash,
        reason: 'Partial diagnostic is never publishable',
        idempotencyKey: randomUUID(),
      })
    );
  }
);
