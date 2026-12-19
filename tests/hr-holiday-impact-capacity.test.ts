import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';

// The fixture installs and asserts an isolated database before application imports.
const { fixture, db, day, measured } =
  await import('./helpers/hr-roster-fixture');
const { atomic } = await import('../src/core/db/atomic');
const { prepareImpacts } =
  await import('../src/modules/hr/holiday-observances/impacts');
const { hrWorkQuantityStatement } =
  await import('../src/config/db/hr-work-quantity-schema');
const { hrPayroll, hrTimesheet } =
  await import('../src/config/db/hr-operations-schema');

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function seedDrafts(f: Fixture, count: number) {
  const ids = Array.from({ length: count }, () => randomUUID());
  const now = Date.now();
  // Synthetic dependency rows only: no quantity, payroll or holiday lifecycle is
  // claimed here. Actual impact reads and atomic guards are exercised below.
  await db().run(sql`insert into hr_work_quantity_statement
    (id,company_id,person_id,start_on,end_on,source_fingerprint,source_json,result_json,scope_json,created_by,created_at,updated_at)
    select value,${f.company.id},${f.people[0].id},${day},${day},${'a'.repeat(64)},'{}','{}','[]',${f.admin.userId},${now},${now}
    from json_each(${JSON.stringify(ids)})`);
  return ids;
}

test(
  'C3E 5000 real dependencies remain bounded and reject 5001 or stale atomic adoption',
  { timeout: 180000 },
  async (t) => {
    const f = await fixture();
    const ids = await seedDrafts(f, 5000);
    const started = performance.now();
    const p = await measured('C3E impacts 5000 prepare', () =>
      prepareImpacts(f.admin, [day], f.people[0].id)
    );
    assert.equal(p.rows.length, 5000);
    assert.deepEqual(p.blockers, []);
    assert.deepEqual(JSON.parse(JSON.stringify(p.counts)), [
      { recordType: 'quantity_statement', count: 5000 },
    ]);
    const page = await measured('C3E impacts 5000 last SQL page', () =>
      p.page({ page: 100, pageSize: 50 })
    );
    assert.equal(page.total, 5000);
    assert.equal(page.items.length, 50);
    assert.ok(
      page.items.every(
        (r) => r.canOpenRecord && r.recordType === 'quantity_statement'
      )
    );
    const ordered = [...ids].sort();
    assert.deepEqual(
      Array.from(page.items, (r) => r.id),
      ordered.slice(4950)
    );
    const guardStarted = performance.now();
    await measured('C3E impacts 5000 unchanged atomic guard', () =>
      atomic(() => p.guards())
    );
    t.diagnostic(
      JSON.stringify({
        case: '5000 sources',
        prepareAndPageMs: Math.round(guardStarted - started),
        atomicGuardMs: Math.round(performance.now() - guardStarted),
        scope: 'Local test elapsed time; not a production latency guarantee.',
      })
    );

    // A version change with the same IDs/count must fail, and writes before the
    // guard must roll back. This is stronger than checking only for new blockers.
    await db()
      .update(hrWorkQuantityStatement)
      .set({ version: 2 })
      .where(eq(hrWorkQuantityStatement.id, ids[0]));
    await assert.rejects(() =>
      measured('C3E impacts 5000 stale version rollback', () =>
        atomic((q) => [
          q
            .update(hrWorkQuantityStatement)
            .set({ reason: 'must roll back' })
            .where(eq(hrWorkQuantityStatement.id, ids[1])),
          ...p.guards(),
        ])
      )
    );
    const [unchanged] = await db()
      .select()
      .from(hrWorkQuantityStatement)
      .where(eq(hrWorkQuantityStatement.id, ids[1]));
    assert.equal(unchanged.reason, '');

    const sameCount = await prepareImpacts(f.admin, [day], f.people[0].id);
    const replacementId = randomUUID();
    await db()
      .update(hrWorkQuantityStatement)
      .set({ id: replacementId })
      .where(eq(hrWorkQuantityStatement.id, ids[0]));
    await assert.rejects(() =>
      measured('C3E impacts 5000 same count different ID', () =>
        atomic(() => [sameCount.guards()[0]])
      )
    );
    const statusChange = await prepareImpacts(f.admin, [day], f.people[0].id);
    // Synthetic status mutation isolates the captured tuple guard; no actual
    // quantity confirmation is claimed from this capacity fixture.
    await db()
      .update(hrWorkQuantityStatement)
      .set({
        status: 'confirmed',
        confirmedBy: f.admin.userId,
        confirmedAt: Date.now(),
      })
      .where(eq(hrWorkQuantityStatement.id, replacementId));
    await assert.rejects(() =>
      measured('C3E impacts 5000 same count different status', () =>
        atomic(() => [statusChange.guards()[0]])
      )
    );
    const fresh = await prepareImpacts(f.admin, [day], f.people[0].id);
    await seedDrafts(f, 1);
    await assert.rejects(
      () =>
        measured('C3E impacts 5001 explicit limit', () =>
          prepareImpacts(f.admin, [day], f.people[0].id)
        ),
      /exceed 5000/
    );
    await assert.rejects(() =>
      measured('C3E impacts 5001 phantom atomic guard', () =>
        atomic(() => fresh.guards())
      )
    );
  }
);

test('C3E authorized SQL pages count 25 readable records separately from hidden payroll impact', async () => {
  const f = await fixture();
  const ids = Array.from({ length: 25 }, () => randomUUID());
  const now = Date.now();
  await db().run(sql`insert into hr_timesheet
    (id,company_id,person_id,site_id,date,normal_minutes,created_by,created_at,updated_at)
    select value,${f.company.id},${f.people[0].id},${f.site.id},${day},0,${f.admin.userId},${now},${now}
    from json_each(${JSON.stringify(ids)})`);
  const privateId = randomUUID();
  await db()
    .insert(hrPayroll)
    .values({
      id: privateId,
      companyId: f.company.id,
      personId: f.people[0].id,
      period: day.slice(0, 7),
      grossCents: 0,
      status: 'approved',
      notes: 'Private synthetic payroll detail',
      createdBy: f.admin.userId,
      createdAt: now,
      updatedAt: now,
    });
  const p = await prepareImpacts(f.admin, [day], f.people[0].id);
  assert.equal(p.rows.length, 26);
  assert.ok(p.blockers.includes('holiday_payroll_frozen'));
  assert.ok(p.counts.some((c) => c.recordType === 'payroll' && c.count === 1));
  const page1 = await measured('C3E 25 readable plus hidden page 1', () =>
    p.page({ page: 1, pageSize: 20 })
  );
  const page2 = await measured('C3E 25 readable plus hidden page 2', () =>
    p.page({ page: 2, pageSize: 20 })
  );
  assert.equal(page1.total, 25);
  assert.equal(page2.total, 25);
  assert.equal(page1.items.length, 20);
  assert.equal(page2.items.length, 5);
  assert.deepEqual(
    [...page1.items, ...page2.items].map((r) => r.id),
    [...ids].sort()
  );
  const hiddenTypePage = await p.page({ page: 1, pageSize: 20 }, 'payroll');
  assert.equal(hiddenTypePage.total, 0);
  assert.equal(hiddenTypePage.items.length, 0);
  const publicPages = JSON.stringify({ page1, page2, hiddenTypePage });
  assert.equal(publicPages.includes(privateId), false);
  assert.equal(publicPages.includes('Private synthetic payroll detail'), false);
  const other = await fixture();
  assert.equal(
    (await prepareImpacts(other.admin, [day], other.people[0].id)).rows.length,
    0
  );
  // SQLite/D1 encode guards via the same NOT NULL column; the shared atomic
  // adapter may safely attribute this second guard failure to the first one.
  await assert.rejects(
    () => atomic(() => p.guards()),
    /adopted records|Personal calendar changed/
  );
});
