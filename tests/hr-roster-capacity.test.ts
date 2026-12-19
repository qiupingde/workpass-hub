import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { and, asc, eq, sql } from 'drizzle-orm';

import { hrAuditLog } from '../src/config/db/hr-core-schema';
import { hrOperationReceipt } from '../src/config/db/hr-operations-schema';
import {
  hrScheduleDayControl,
  hrSchedulePlan,
  hrSchedulePlanItem,
} from '../src/config/db/hr-roster-schema';
import { hrScheduleAssignment } from '../src/config/db/hr-scheduling-schema';
import {
  addDay,
  command,
  create,
  day,
  db,
  detail,
  fixture,
  measured,
  preview,
  publish,
  readDay,
  withdraw,
} from './helpers/hr-roster-fixture';

const enabled = process.env.HR_ROSTER_CAPACITY === '1';
const digest = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');
async function state(companyId: string) {
  const result: Record<string, string> = {};
  for (const [label, table] of [
    ['assignments', hrScheduleAssignment],
    ['plans', hrSchedulePlan],
    ['items', hrSchedulePlanItem],
    ['audits', hrAuditLog],
    ['receipts', hrOperationReceipt],
  ] as const) {
    result[label] = digest(
      await db()
        .select()
        .from(table)
        .where(eq(table.companyId, companyId))
        .orderBy(asc(table.id))
    );
  }
  return result;
}

test(
  'actual 5000-person-day service publication and last-item concurrent withdrawal failure preserve all-or-nothing state',
  { skip: !enabled, timeout: 900000 },
  async () => {
    const f = await fixture(100),
      endOn = addDay(day, 49);
    await assert.rejects(
      create(f, { endOn: addDay(day, 50) }),
      '5100 targets exceed the public capacity'
    );
    const created = await measured('create-5000-person-days', () =>
      create(f, { endOn })
    );
    const initial = await detail(f.admin, created.id);
    assert.equal(initial.counts.people, 100);
    assert.equal(initial.counts.personDays, 5000);
    assert.equal(initial.counts.included, 5000);
    const published = await publish(f.admin, created.id);
    const completed = await detail(f.admin, created.id);
    assert.equal(completed.status, 'published');
    assert.equal(completed.counts.active, 5000);
    const rows: Array<typeof hrScheduleAssignment.$inferSelect> = await db()
      .select()
      .from(hrScheduleAssignment)
      .where(eq(hrScheduleAssignment.companyId, f.company.id));
    assert.equal(rows.length, 5000);
    assert.equal(new Set(rows.map((row) => row.originPlanItemId)).size, 5000);
    assert.ok(
      rows.every((row) => row.originPlanItemId && row.startOn === row.endOn)
    );
    const controls: Array<typeof hrScheduleDayControl.$inferSelect> = await db()
      .select()
      .from(hrScheduleDayControl)
      .where(eq(hrScheduleDayControl.companyId, f.company.id));
    assert.equal(
      controls.filter(
        (row) => row.businessDate >= day && row.businessDate <= endOn
      ).length,
      5000
    );
    const repeated: any = await command(
      f.admin,
      'plan.publish',
      published.input
    );
    assert.equal(repeated.replayed, true);
    assert.equal((await detail(f.admin, created.id)).counts.active, 5000);

    const removal = await measured('withdraw-draft-5000-person-days', () =>
      withdraw(
        f,
        created.id,
        f.people.map((p) => p.id),
        day,
        endOn
      )
    );
    const ready = await preview(f.admin, removal.id);
    assert.equal(ready.counts.personDays, 5000);
    assert.equal(ready.counts.errors, 0);
    assert.equal(ready.counts.selectedChanged, 5000);
    const [last] = await db()
      .select()
      .from(hrSchedulePlanItem)
      .where(
        and(
          eq(hrSchedulePlanItem.companyId, f.company.id),
          eq(hrSchedulePlanItem.planId, removal.id),
          eq(hrSchedulePlanItem.ordinal, 4999)
        )
      );
    assert.ok(last);
    const current = await readDay(f.admin, last.personId, last.businessDate);
    const q = db(),
      originalBatch = q.batch;
    let injected = false,
      expected: Record<string, string> | undefined;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await command(f.admin, 'day.lock', {
          personId: last.personId,
          businessDate: last.businessDate,
          version: current.dayControl.version,
          reason: 'Synthetic capacity race',
          idempotencyKey: randomUUID(),
        });
        expected = await state(f.company.id);
      }
      return originalBatch.call(q, statements);
    };
    try {
      await measured('withdraw-publish-5000-concurrent-last-lock', async () => {
        await assert.rejects(
          command(f.admin, 'plan.publish', {
            id: removal.id,
            version: ready.version,
            manifestHash: ready.manifestHash,
            idempotencyKey: randomUUID(),
          })
        );
      });
    } finally {
      q.batch = originalBatch;
    }
    assert.equal(injected, true);
    assert.ok(expected);
    assert.deepEqual(
      await state(f.company.id),
      expected,
      'all candidate, plan, assignment, audit and receipt rows exactly match the point after the independent lock committed'
    );
    assert.equal((await detail(f.admin, created.id)).counts.active, 5000);
    assert.equal((await detail(f.admin, removal.id)).status, 'draft');
    assert.equal(
      (await readDay(f.admin, last.personId, last.businessDate)).dayControl
        .locked,
      true
    );
    const fk = await db().all(sql`pragma foreign_key_check`);
    assert.equal(fk.length, 0);
  }
);
