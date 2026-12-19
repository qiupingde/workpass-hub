import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

import type { PayrollTimeSlice } from '../src/config/hr/payroll-calculation';
import { allocatePayrollTime } from '../src/modules/hr/payroll-settlement/math-time';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-payroll-bridge-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-bridge-tests',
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
const d1 = process.env.HR_PAYROLL_BRIDGE_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db'),
  { atomic } = await import('../src/core/db/atomic'),
  { hrTimesheet, hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema'),
  { loadQuantitySources } =
    await import('../src/modules/hr/work-quantities/source-data'),
  { leaveManagementCommand } =
    await import('../src/modules/hr/leave-management');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

async function fixture(holiday = true) {
  const f = await quantityFixture();
  if (holiday)
    await leaveManagementCommand(f.admin, 'calendar.save', {
      version: 0,
      definition: {
        timezone: 'Asia/Singapore',
        holidays: ['2026-10-01'],
        workingDates: [],
      },
      idempotencyKey: randomUUID(),
    });
  const rich = await richQuantityDay(f, '2026-09-30', { night: true });
  return { ...f, rich };
}
const month = (personId: string) => ({
  personId,
  startOn: '2026-10-01',
  endOn: '2026-10-31',
});
type Source = Awaited<ReturnType<typeof loadQuantitySources>>;
function slices(source: Source): PayrollTimeSlice[] {
  return source.actualSlicesByCalculation[0]!.slices.map((s) => {
    assert.ok(s.siteId);
    return {
      date: s.date,
      sourceKey: `time:${s.timesheetId}`,
      timesheetId: s.timesheetId,
      siteId: s.siteId,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      buckets: s.counted,
    };
  });
}

test('PB01 previous business-day loading retains exact two-date PH buckets without expanding canonical month or original default', async () => {
  const f = await fixture(),
    ordinary = await loadQuantitySources(f.admin, month(f.person.id)),
    source = await loadQuantitySources(f.admin, month(f.person.id), {
      includePreviousBusinessDay: true,
    });
  assert.equal(ordinary.sources.richDays.length, 0);
  assert.equal(source.sources.richDays.length, 1);
  const day = source.sources.richDays[0]!;
  assert.equal(day.status, 'verified');
  assert.equal(day.counted!.buckets.normal, 120);
  assert.equal(day.counted!.buckets.public_holiday, 360);
  assert.equal(
    source.actualSlicesByCalculation[0]!.calculationId,
    f.rich.calculationId
  );
  const actual = slices(source).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(
    actual.map((s) => [
      s.date,
      s.startMinute,
      s.endMinute,
      s.buckets.normal,
      s.buckets.public_holiday,
    ]),
    [
      ['2026-09-30', 1320, 1440, 120, 0],
      ['2026-10-01', 0, 360, 0, 360],
    ]
  );
  // Database adapters can return arrays with a different prototype; compare the serialized contract.
  assert.equal(
    JSON.stringify(source.sources.days),
    JSON.stringify(ordinary.sources.days)
  );
  assert.equal(
    JSON.stringify(source.sourceState.canonical),
    JSON.stringify(ordinary.sourceState.canonical)
  );
  assert.equal(source.sourceState.canonical.length, 1);
  assert.equal('actualSlicesByCalculation' in source.sourceState, false);
  assert.equal('actualSlicesByCalculation' in source.sources, false);
});

test('PB02 whole-day normal adjustment allocates once across months using the declared order', async () => {
  const f = await fixture(false),
    source = await loadQuantitySources(f.admin, month(f.person.id), {
      includePreviousBusinessDay: true,
    }),
    before = source.sources.richDays[0]!.counted!.buckets;
  assert.equal(before.normal, 480);
  const remaining = { ...before, normal: 300 },
    input = {
      businessDate: '2026-09-30',
      before,
      remaining,
      slices: slices(source),
    };
  const early = allocatePayrollTime({ ...input, order: 'earliest_first' }),
    late = allocatePayrollTime({ ...input, order: 'latest_first' });
  assert.deepEqual(
    early.slices.map((s) => [s.date, s.deducted.normal, s.remaining.normal]),
    [
      ['2026-09-30', 120, 0],
      ['2026-10-01', 60, 300],
    ]
  );
  assert.deepEqual(
    late.slices.map((s) => [s.date, s.deducted.normal, s.remaining.normal]),
    [
      ['2026-09-30', 0, 120],
      ['2026-10-01', 180, 180],
    ]
  );
  assert.equal(
    early.slices.reduce((total, s) => total + s.remaining.normal, 0),
    300
  );
  assert.equal(
    late.slices.reduce((total, s) => total + s.remaining.normal, 0),
    300
  );
  assert.throws(() =>
    allocatePayrollTime({
      ...input,
      order: 'earliest_first',
      slices: input.slices.filter((s) => s.date.startsWith('2026-10')),
    })
  );
});

test('PB03 any modified linked actual date invalidates the complete rich source and exposes no partial slices', async () => {
  const f = await fixture(),
    input = month(f.person.id),
    source = await loadQuantitySources(f.admin, input, {
      includePreviousBusinessDay: true,
    }),
    actual = slices(source);
  const first = actual.find((s) => s.date === '2026-09-30')!;
  await db()
    .update(hrTimesheet)
    .set({ normalMinutes: 1, version: sql`${hrTimesheet.version}+1` })
    .where(eq(hrTimesheet.id, first.timesheetId));
  const changed = await loadQuantitySources(f.admin, input, {
    includePreviousBusinessDay: true,
  });
  assert.equal(changed.sources.richDays[0]!.status, 'unavailable');
  assert.deepEqual(changed.actualSlicesByCalculation[0]!.slices, []);
  assert.ok(
    changed.sources.richDays[0]!.reasonCodes.includes(
      'quantity_rich_times_modified'
    )
  );
  assert.equal(changed.sourceState.canonical.length, 1);
});

test('PB04 a previous-month linked-time mutation fails the captured October atomic source guard', async () => {
  const f = await fixture(),
    source = await loadQuantitySources(f.admin, month(f.person.id), {
      includePreviousBusinessDay: true,
    }),
    first = slices(source).find((s) => s.date === '2026-09-30')!;
  await db()
    .update(hrTimesheet)
    .set({ version: sql`${hrTimesheet.version}+1` })
    .where(eq(hrTimesheet.id, first.timesheetId));
  const requestKey = randomUUID();
  await assert.rejects(
    atomic((q) => [
      q.insert(hrOperationReceipt).values({
        id: randomUUID(),
        companyId: f.company.id,
        actorId: f.admin.userId,
        requestKey,
        action: 'synthetic.source.guard',
        fingerprint: '{}',
        resultJson: '{}',
        createdAt: Date.now(),
      }),
      ...source.guards(),
    ]),
    /changed|constraint|guard/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, requestKey))
    ).length,
    0
  );
});

test('PB05 previous-day option respects the supported date lower bound and remains opt-in', async () => {
  const f = await quantityFixture(),
    input = {
      personId: f.person.id,
      startOn: '2000-01-01',
      endOn: '2000-01-31',
    },
    ordinary = await loadQuantitySources(f.admin, input),
    source = await loadQuantitySources(f.admin, input, {
      includePreviousBusinessDay: true,
    });
  assert.equal(
    JSON.stringify(source.sources),
    JSON.stringify(ordinary.sources)
  );
  assert.equal(
    JSON.stringify(source.sourceState),
    JSON.stringify(ordinary.sourceState)
  );
  assert.deepEqual(source.actualSlicesByCalculation, []);
  await atomic(() => source.guards());
});
