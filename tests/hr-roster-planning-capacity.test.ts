import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';

import type {
  PlanningChoice,
  PlanningForecast,
  PlanningPage,
  PlanningPublishedRun,
  PlanningRun,
} from '../src/config/hr/roster-planning';
import {
  addDay,
  day,
  db,
  fixture,
  measured,
  publish,
  withdraw,
} from './helpers/hr-roster-fixture';

const { rosterPlanningCommand: command, getRosterPlanning: get } =
  await import('../src/modules/hr/roster-planning');
const { hrPlanningRun: runs } =
  await import('../src/config/db/hr-roster-planning-schema');
const { hrScheduleAssignment: assignments } =
  await import('../src/config/db/hr-scheduling-schema');
const enabled = process.env.HR_ROSTER_PLANNING_CAPACITY === '1';

test(
  'PX01 real service supports 100 people, 31 dates, 200 demands and 1000 slots with atomic publish, replay and retained withdrawal history',
  { skip: !enabled, timeout: 300000 },
  async () => {
    const f = await fixture(100),
      endOn = addDay(day, 30);
    const profile = await command(f.admin, 'profile.save', {
      name: 'Explicit synthetic capacity profile',
      definition: {
        minRestMinutes: 600,
        maxConsecutiveDays: null,
        maxNetMinutesPerDay: 480,
        maxNetMinutesPerWeek: 3360,
        maxNetMinutesPerMonth: null,
        weekStartsOn: 1,
        applicabilityNote:
          'Synthetic capacity case; no statutory or production capacity claim.',
      },
      idempotencyKey: randomUUID(),
    });
    await command(f.admin, 'profile.publish', {
      id: profile.id,
      version: 1,
      expectedLatestPublishedId: null,
      idempotencyKey: randomUUID(),
    });
    const demands = Array.from({ length: 200 }, (_, i) => ({
      id: randomUUID(),
      businessDate: addDay(day, i % 31),
      siteId: f.site.id,
      shiftId: f.shift.id,
      requiredSkillIds: [],
      headcount: 5,
    }));
    const input = {
      name: 'Synthetic maximum planning run',
      startOn: day,
      endOn,
      profileId: profile.id,
      selection: { mode: 'explicit', personIds: f.people.map((p) => p.id) },
      demands,
      reason:
        'Exercise all four planning limits through real service state transitions',
      idempotencyKey: randomUUID(),
    };
    async function untouchedActual() {
      const result: Record<string, unknown> = {};
      for (const table of [
        'hr_timesheet',
        'hr_work_limit_day_revision',
        'hr_work_quantity_statement',
        'hr_work_quantity_line',
        'hr_work_quantity_claim',
      ])
        result[table] = await db().all(
          sql`select * from ${sql.raw(table)} where company_id=${f.company.id} order by rowid`
        );
      return result;
    }
    const beforeActual = await untouchedActual();
    const created = await measured('capacity-create-100-31-200-1000', () =>
      command(f.admin, 'run.create', input)
    );
    await measured('capacity-generate-100-31-200-1000', () =>
      command(f.admin, 'run.generate', {
        id: created.id,
        version: 1,
        idempotencyKey: randomUUID(),
      })
    );
    let run = (await measured('capacity-generated-detail', () =>
      get(f.admin, { view: 'run', id: created.id })
    )) as PlanningRun;
    assert.equal(run.outcome, 'feasible');
    assert.equal(run.status, 'generated');
    assert.deepEqual(run.counts, { fixed: 0, proposed: 1000, unfilled: 0 });
    assert.equal(run.peopleCount, 100);
    assert.equal(run.demandCount, 200);
    const selected: PlanningChoice[] = [];
    for (let page = 1; page <= 20; page++) {
      const data = (await get(f.admin, {
        view: 'choices',
        id: run.id,
        page,
        pageSize: 50,
      })) as PlanningPage<PlanningChoice>;
      assert.equal(data.total, 1000);
      assert.equal(data.items.length, 50);
      selected.push(...data.items);
    }
    assert.equal(
      new Set(selected.map((c) => `${c.personId}:${c.businessDate}`)).size,
      1000
    );
    for (const d of demands)
      assert.equal(selected.filter((c) => c.demandId === d.id).length, 5);
    const [stored] = await db().select().from(runs).where(eq(runs.id, run.id));
    assert.ok(Buffer.byteLength(stored.sourceJson) <= 1900000);
    assert.ok(Buffer.byteLength(stored.resultJson) <= 1900000);
    assert.equal(
      (
        await db()
          .select()
          .from(assignments)
          .where(eq(assignments.companyId, f.company.id))
      ).length,
      0
    );
    const personId = f.people[0].id,
      expected = selected.filter((c) => c.personId === personId).length * 480;
    const preview = (await measured(
      'capacity-one-person-proposal-forecast',
      () => get(f.admin, { view: 'runForecast', id: run.id, personId })
    )) as PlanningForecast;
    assert.equal(preview.plannedNetMinutes, expected);
    await measured('capacity-review-1000', () =>
      command(f.admin, 'run.review', {
        id: run.id,
        version: run.version,
        manifestHash: run.manifestHash,
        reason: 'Explicit maximum-case review',
        idempotencyKey: randomUUID(),
      })
    );
    run = (await get(f.admin, { view: 'run', id: run.id })) as PlanningRun;
    const request = {
      id: run.id,
      version: run.version,
      manifestHash: run.manifestHash,
      idempotencyKey: randomUUID(),
    };
    const published = await measured('capacity-publish-1000', () =>
      command(f.admin, 'run.publish', request)
    );
    assert.deepEqual(
      await measured('capacity-publish-replay', () =>
        command(f.admin, 'run.publish', request)
      ),
      published
    );
    assert.equal(
      (
        await db()
          .select()
          .from(assignments)
          .where(eq(assignments.companyId, f.company.id))
      ).length,
      1000
    );
    const current = (await measured('capacity-current-person-forecast', () =>
      get(f.employee, { view: 'forecast', startOn: day, endOn })
    )) as PlanningForecast;
    assert.equal(current.plannedNetMinutes, expected);
    assert.equal(current.actualUsage.status, 'not_configured');
    assert.equal(current.plannedOvertime, 'not_inferred');
    const history = (await measured('capacity-own-published-projection', () =>
      get(f.employee, { view: 'publishedRun', id: run.id })
    )) as PlanningPublishedRun;
    assert.equal(history.forecast.plannedNetMinutes, expected);
    assert.equal(history.forecast.sourceCurrent, true);
    assert.ok(history.choices.every((c) => c.personId === personId));
    const firstDate = selected.find(
      (c) => c.personId === personId
    )!.businessDate;
    const withdrawal = await withdraw(
      f,
      run.planId!,
      [personId],
      firstDate,
      firstDate
    );
    await publish(f.admin, withdrawal.id);
    const retained = (await measured('capacity-withdrawn-history', () =>
      get(f.employee, { view: 'publishedRun', id: run.id })
    )) as PlanningPublishedRun;
    assert.equal(retained.forecast.plannedNetMinutes, expected);
    assert.equal(retained.forecast.sourceCurrent, false);
    assert.ok(
      retained.choices.some(
        (c) =>
          c.businessDate === firstDate && c.currentLifecycle === 'withdrawn'
      )
    );
    const after = (await get(f.employee, {
      view: 'forecast',
      startOn: day,
      endOn,
    })) as PlanningForecast;
    assert.equal(after.plannedNetMinutes, expected - 480);
    assert.deepEqual(
      await untouchedActual(),
      beforeActual,
      'Planning must not mutate canonical time, actual limit usage or quantities'
    );
  }
);
