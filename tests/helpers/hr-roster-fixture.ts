import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { sql } from 'drizzle-orm';

import type {
  RosterCommandData,
  RosterDay,
  RosterMutationResult,
  RosterPage,
  RosterPlan,
  RosterPlanCreate,
  RosterPlanItem,
} from '../../src/config/hr/roster';
import type { ScheduleShiftDefinition } from '../../src/config/hr/scheduling';
import type { HrContext } from '../../src/config/hr/types';
import { measureD1, type D1Metrics } from './d1-metrics';
import { cleanupHrTest } from './hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-roster-integration-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-roster-integration-test-only',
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
export const d1 = process.env.HR_ROSTER_INTEGRATION_D1 === '1';
const dispose = d1
  ? await (
      await import('./local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const measurements: D1Metrics[] = [];
// Fail before the first application write if a test's static module imports
// evaluated envConfigs before this isolated fixture installed its environment.
const { envConfigs } = await import('../../src/config');
try {
  assert.equal(
    envConfigs.database_url,
    `file:${directory}/test.db`,
    'Refuse fixture writes: application database escaped the isolated test URL'
  );
  assert.equal(
    envConfigs.database_provider,
    d1 ? 'd1' : 'sqlite',
    'Refuse fixture writes: application database provider was initialized too early'
  );
} catch (error) {
  await dispose?.();
  await cleanupHrTest(directory);
  throw error;
}
export const { db } = await import('../../src/core/db');
const { user } = await import('../../src/config/db/schema');
export const { coreCommand, createCompany, getContext } =
  await import('../../src/modules/hr/core');
export const { getRoster: get, rosterCommand: command } =
  await import('../../src/modules/hr/roster');
export const { getScheduling, scheduleCommand } =
  await import('../../src/modules/hr/scheduling');
export const { operationsCommand } =
  await import('../../src/modules/hr/operations');
after(async () => {
  if (process.env.HR_ROSTER_METRICS_PATH)
    await writeFile(
      process.env.HR_ROSTER_METRICS_PATH,
      JSON.stringify(
        {
          provider: d1 ? 'local-workerd-d1' : 'sqlite',
          scope:
            'Actual service calls; excludes HTTP authentication and production latency/CPU guarantees.',
          measurements,
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

export async function measured<T>(label: string, callback: () => Promise<T>) {
  if (!meter) return callback();
  const { result, metrics } = await meter.run(label, callback, (record) =>
    measurements.push(record)
  );
  assert.ok(
    metrics.maxBindingsPerStatement <= 100,
    `${label}: at most 100 bindings per statement`
  );
  assert.ok(metrics.maxSqlBytes <= 100000, `${label}: SQL size budget`);
  assert.ok(
    metrics.maxBoundValueBytes <= 2000000,
    `${label}: bound value size budget`
  );
  return result;
}
export const day = '2035-06-15';
export const addDay = (d: string, count = 1) =>
  new Date(Date.parse(d) + count * 86400000).toISOString().slice(0, 10);
export const weekday = (d: string) =>
  new Date(d + 'T00:00:00Z').getUTCDay() || 7;
const rounding = {
  minimumMinutes: 0,
  roundingMinutes: 1 as const,
  rounding: 'floor' as const,
};
export const definition: ScheduleShiftDefinition = {
  code: 'DAY',
  name: 'Synthetic day shift',
  enabled: true,
  validFrom: '2035-01-01',
  validUntil: '2035-12-31',
  days: Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    dayType: 'work',
    startMinute: 540,
    endMinute: 1080,
    breaks: [{ startMinute: 720, endMinute: 780 }],
  })),
  earlyOvertime: rounding,
  lateOvertime: rounding,
  restDay: rounding,
  publicHoliday: rounding,
  lateGraceMinutes: 0,
  earlyLeaveGraceMinutes: 0,
  graceMode: 'anomaly_only',
  maxWorkMinutes: null,
};
export async function shift(
  ctx: HrContext,
  changes: Partial<ScheduleShiftDefinition> = {}
) {
  const saved = (await scheduleCommand(ctx, 'shift.save', {
    definition: { ...definition, ...changes },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(ctx, 'shift.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return saved;
}
export async function fixture(count = 1) {
  const owner = randomUUID(),
    employeeId = randomUUID(),
    foremanId = randomUUID(),
    financeId = randomUUID();
  for (const [id, name] of [
    [owner, 'HR'],
    [employeeId, 'Employee'],
    [foremanId, 'Foreman'],
    [financeId, 'Finance'],
  ]) {
    await db()
      .insert(user)
      .values({
        id,
        name: `Synthetic ${name}`,
        email: `${id}@roster-integration.example.test`,
      });
  }
  const company = await createCompany(owner, {
    name: 'Synthetic roster integration',
  });
  const admin = await getContext(owner, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic roster site',
  });
  const people = Array.from({ length: count }, (_, i) => ({
    id: randomUUID(),
    assignmentId: randomUUID(),
    name: `Synthetic worker ${String(i + 1).padStart(4, '0')}`,
  }));
  const now = Date.now();
  // Only fixture setup is seeded in bulk. Every roster state transition uses the public service.
  await db().run(
    sql`insert into hr_person(id,company_id,full_name,personnel_code,status,created_by,created_at,updated_at) select json_extract(value,'$.id'),${company.id},json_extract(value,'$.name'),json_extract(value,'$.name'),'active',${owner},${now},${now} from json_each(${JSON.stringify(people)})`
  );
  await db().run(
    sql`insert into hr_assignment(id,company_id,person_id,site_id,foreman_user_id,start_on,created_at,updated_at) select json_extract(value,'$.assignmentId'),${company.id},json_extract(value,'$.id'),${site.id},${foremanId},'2035-01-01',${now},${now} from json_each(${JSON.stringify(people)})`
  );
  for (const [userId, role, personId] of [
    [employeeId, 'employee', people[0]!.id],
    [foremanId, 'foreman', undefined],
    [financeId, 'finance', undefined],
  ]) {
    await coreCommand(admin, 'member.save', {
      email: `${userId}@roster-integration.example.test`,
      role,
      personId,
    });
  }
  return {
    company,
    admin,
    people,
    site,
    shift: await shift(admin),
    employee: await getContext(employeeId, company.id),
    foreman: await getContext(foremanId, company.id),
    finance: await getContext(financeId, company.id),
  };
}
export type Fixture = Awaited<ReturnType<typeof fixture>>;
export const detail = async (ctx: HrContext, id: string) =>
  (await get(ctx, { view: 'plan', id })) as RosterPlan;
export const readDay = async (
  ctx: HrContext,
  personId: string,
  businessDate = day
) => (await get(ctx, { view: 'day', personId, businessDate })) as RosterDay;
export async function listItems(ctx: HrContext, planId: string) {
  const result: RosterPlanItem[] = [];
  for (let page = 1; ; page++) {
    const data = (await get(ctx, {
      view: 'items',
      planId,
      page,
      pageSize: 50,
    })) as RosterPage<RosterPlanItem>;
    result.push(...data.items);
    if (result.length >= data.total) return result;
  }
}
export async function create(
  f: Fixture,
  changes: Partial<RosterPlanCreate> = {}
) {
  const data: RosterPlanCreate = {
    name: 'Synthetic manual plan',
    sourceKind: 'person',
    startOn: day,
    endOn: day,
    selection: { mode: 'explicit', personIds: f.people.map((p) => p.id) },
    exclusions: { dates: [], weekdays: [], locked: false },
    template: { kind: 'shift', shiftId: f.shift.id },
    reason: 'Synthetic acceptance scenario',
    idempotencyKey: randomUUID(),
    ...changes,
  };
  return (await command(f.admin, 'plan.create', data)) as RosterMutationResult;
}
export async function preview(ctx: HrContext, planId: string) {
  let plan = await detail(ctx, planId);
  for (let steps = 0; !plan.previewComplete; steps++) {
    assert.ok(
      steps < 51,
      'preview makes bounded progress at the configured 5000-item capacity'
    );
    await measured(`preview-${planId}-${steps}`, () =>
      command(ctx, 'plan.preview', {
        id: plan.id,
        version: plan.version,
        idempotencyKey: randomUUID(),
      })
    );
    const next = await detail(ctx, plan.id);
    assert.ok(
      next.previewProcessed > plan.previewProcessed,
      'each preview POST advances the persisted cursor'
    );
    plan = next;
  }
  return plan;
}
export async function publish(
  ctx: HrContext,
  planId: string,
  requestKey = randomUUID()
) {
  const p = await preview(ctx, planId);
  if (p.counts.errors)
    assert.fail(
      JSON.stringify(
        (await listItems(ctx, planId)).filter((i) =>
          i.issues.some((x) => x.severity === 'error')
        )
      )
    );
  assert.equal(p.ready, true);
  assert.ok(p.manifestHash);
  const input: RosterCommandData['plan.publish'] = {
    id: p.id,
    version: p.version,
    manifestHash: p.manifestHash,
    idempotencyKey: requestKey,
  };
  const result = (await measured(`publish-${planId}`, () =>
    command(ctx, 'plan.publish', input)
  )) as RosterMutationResult;
  return { input, result };
}
export async function withdraw(
  f: Fixture,
  sourcePlanId: string,
  personIds = f.people.map((p) => p.id),
  startOn = day,
  endOn = day
) {
  const result = (await command(f.admin, 'plan.withdraw', {
    sourcePlanId,
    name: 'Synthetic withdrawal',
    startOn,
    endOn,
    selection: { mode: 'explicit', personIds },
    exclusions: { dates: [], weekdays: [], locked: false },
    reason: 'Synthetic explicit withdrawal',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  return result;
}
export async function team(f: Fixture, positions = f.people.map((_, i) => i)) {
  const created = (await command(f.admin, 'team.save', {
    code: 'TEAM-' + randomUUID().slice(0, 8),
    name: 'Synthetic team',
    status: 'active',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  const members: RosterMutationResult[] = [];
  for (const position of positions)
    members.push(
      (await command(f.admin, 'member.save', {
        teamId: created.id,
        personId: f.people[position]!.id,
        startOn: '2035-01-01',
        endOn: null,
        status: 'active',
        reason: 'Synthetic membership',
        idempotencyKey: randomUUID(),
      })) as RosterMutationResult
    );
  return { ...created, members };
}
