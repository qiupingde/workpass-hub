/** Cross-module invariants: real business commands, isolated SQLite or local workerd D1. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type {
  WorkQuantityAllowanceDefinition,
  WorkQuantityMutationResult,
  WorkQuantityPreview,
  WorkQuantityStatement,
} from '../src/config/hr/work-quantities';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(
  join(tmpdir(), 'workpass-quantity-invariants-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-quantity-invariants-test-only',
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
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrWorkLimitDayRevision } =
  await import('../src/config/db/hr-work-limit-schema');
const { hrWorkQuantityClaim } =
  await import('../src/config/db/hr-work-quantity-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { workLimitCommand, getWorkLimits } =
  await import('../src/modules/hr/work-limits');
const { workQuantityCommand: command, getWorkQuantities: get } =
  await import('../src/modules/hr/work-quantities');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
const fraction = (numerator: number, denominator = 1) => ({
  numerator,
  denominator,
});
async function fixture() {
  const owner = randomUUID(),
    employee = randomUUID();
  for (const id of [owner, employee])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic quantity user',
        email: `${id}@quantity.example.test`,
      });
  const company = await createCompany(owner, {
      name: 'Synthetic quantity invariants',
    }),
    admin = await getContext(owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic quantity worker',
    }),
    site = await coreCommand(admin, 'site.save', {
      name: 'Synthetic quantity site',
    });
  await coreCommand(admin, 'member.save', {
    email: `${employee}@quantity.example.test`,
    role: 'employee',
    personId: person.id,
    active: true,
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    startOn: '2030-01-01',
    endOn: '2030-12-31',
  });
  return {
    admin,
    company,
    person,
    site,
    worker: await getContext(employee, company.id),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function time(
  f: Fixture,
  date = '2030-03-01',
  startTime = '09:00',
  endTime = '10:00',
  normalMinutes = 60
) {
  const saved = await operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date,
    startTime,
    endTime,
    normalMinutes,
    otMinutes: 0,
    breakMinutes: 0,
    remark: 'Synthetic quantity source',
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(f.admin, 'time.submit', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(f.admin, 'time.approve', {
    id: saved.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  return saved;
}
function definition(): WorkQuantityAllowanceDefinition {
  const date = '2030-03-01';
  return {
    code: 'HOURS',
    name: 'Explicit hourly quantity',
    effectiveFrom: date,
    effectiveUntil: null,
    applicabilityNote: 'Synthetic formula only',
    measurement: 'canonical_work',
    unit: 'hour',
    occurrence: 'calendar_date',
    perSite: false,
    minimumMinutes: 1,
    dayMode: 'whole',
    dailyMinutes: 480,
    fixedPeriod: 'calendar_month',
    proration: 'calendar_days',
    maximumQuantity: null,
    stackingGroup: 'hours',
    allowStacking: false,
    rate: { currency: 'SGD', minorUnits: 125, per: fraction(1) },
    examples: [
      {
        name: 'One hour',
        sources: {
          period: { startOn: date, endOn: date },
          days: [
            {
              date,
              normalMinutes: 60,
              overtimeMinutes: 0,
              timesheetIds: ['sample'],
              sites: [
                {
                  siteId: 'sample-site',
                  normalMinutes: 60,
                  overtimeMinutes: 0,
                  timesheetIds: ['sample'],
                },
              ],
            },
          ],
          richDays: [],
          sessions: [],
          reasonCodes: [],
        },
        expectedQuantity: fraction(1),
      },
    ],
  };
}
async function publish(
  f: Fixture,
  def = definition(),
  prior?: WorkQuantityMutationResult
) {
  const saved = (await command(f.admin, 'allowancePolicy.save', {
    ...(prior ?? {}),
    definition: def,
    idempotencyKey: randomUUID(),
  })) as WorkQuantityMutationResult;
  return (await command(f.admin, 'allowancePolicy.publish', {
    ...saved,
    expectedLatestPublishedId: prior?.id ?? null,
    idempotencyKey: randomUUID(),
  })) as WorkQuantityMutationResult;
}
async function preview(f: Fixture, startOn = '2030-03-01', endOn = startOn) {
  return (await command(f.admin, 'preview', {
    personId: f.person.id,
    startOn,
    endOn,
  })) as WorkQuantityPreview;
}
async function draft(
  f: Fixture,
  p = undefined as WorkQuantityPreview | undefined
) {
  p ??= await preview(f);
  assert.equal(p.status, 'ready');
  return (await command(f.admin, 'statement.create', {
    personId: f.person.id,
    ...p.period,
    expectedFingerprint: p.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as WorkQuantityMutationResult;
}
const detail = async (f: Fixture, id: string) =>
  (await get(f.admin, { view: 'statement', id })) as WorkQuantityStatement;
async function facts(f: Fixture) {
  return {
    time: await db()
      .select()
      .from(hrTimesheet)
      .where(eq(hrTimesheet.companyId, f.company.id))
      .orderBy(hrTimesheet.id),
    revisions: await db()
      .select()
      .from(hrWorkLimitDayRevision)
      .where(eq(hrWorkLimitDayRevision.companyId, f.company.id))
      .orderBy(hrWorkLimitDayRevision.date),
  };
}

test('quantity confirmation, exact replay, replacement and cancellation never alter canonical facts or release the cap', async () => {
  const f = await fixture(),
    t = await time(f);
  await publish(f);
  const cap = (await workLimitCommand(f.admin, 'policy.save', {
    name: 'Explicit 60-minute save cap',
    definition: {
      enforcementStage: 'save',
      weekStartsOn: 1,
      rules: [
        {
          window: 'day',
          metric: 'work_minutes',
          maxMinutes: 60,
          mode: 'block',
        },
      ],
    },
    idempotencyKey: randomUUID(),
  })) as WorkQuantityMutationResult;
  await workLimitCommand(f.admin, 'policy.publish', {
    ...cap,
    expectedCurrentId: null,
    idempotencyKey: randomUUID(),
  });
  const before = await facts(f),
    usageBefore = await getWorkLimits(f.admin, {
      view: 'usage',
      timesheetId: t.id,
    }),
    created = await draft(f);
  const request = {
    ...created,
    reason: 'Confirm independent quantity',
    idempotencyKey: randomUUID(),
  };
  const confirmed = (await command(
    f.admin,
    'statement.confirm',
    request
  )) as WorkQuantityMutationResult;
  assert.deepEqual(
    await command(f.admin, 'statement.confirm', request),
    confirmed
  );
  const saved = await detail(f, created.id);
  assert.equal(saved.status, 'confirmed');
  assert.equal(saved.sourceCurrent, true);
  assert.equal(saved.preview.allowances[0].amountMinorUnits, null);
  const current = await preview(f),
    replacement = (await command(f.admin, 'statement.replace', {
      ...confirmed,
      expectedFingerprint: current.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as WorkQuantityMutationResult;
  assert.equal((await detail(f, confirmed.id)).status, 'confirmed');
  const replaced = (await command(f.admin, 'statement.confirm', {
    ...replacement,
    reason: 'Confirm replacement',
    idempotencyKey: randomUUID(),
  })) as WorkQuantityMutationResult;
  assert.equal((await detail(f, confirmed.id)).status, 'superseded');
  assert.equal((await detail(f, replaced.id)).status, 'confirmed');
  await command(f.admin, 'statement.cancel', {
    ...replaced,
    reason: 'Cancel quantity only',
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(await facts(f), before);
  assert.deepEqual(
    await getWorkLimits(f.admin, { view: 'usage', timesheetId: t.id }),
    usageBefore
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrWorkQuantityClaim)
        .where(
          and(
            eq(hrWorkQuantityClaim.companyId, f.company.id),
            eq(hrWorkQuantityClaim.active, 1)
          )
        )
    ).length,
    0
  );
  await assert.rejects(
    operationsCommand(f.admin, 'time.save', {
      personId: f.person.id,
      siteId: f.site.id,
      date: '2030-03-01',
      startTime: '10:00',
      endTime: '10:10',
      normalMinutes: 10,
      otMinutes: 0,
      breakMinutes: 0,
      remark: 'Still over cap',
      idempotencyKey: randomUUID(),
    }),
    /work limits/i
  );
  assert.deepEqual(await facts(f), before);
});

test('quantity later rate versions leave prior-period source current while same-period new facts invalidate the saved draft', async () => {
  const f = await fixture();
  await time(f);
  const published = await publish(f),
    p = await preview(f, '2030-03-01', '2030-03-03'),
    created = await draft(f, p);
  await publish(
    f,
    {
      ...definition(),
      effectiveFrom: '2030-04-01',
      rate: { currency: 'SGD', minorUnits: 250, per: fraction(1) },
    },
    published
  );
  assert.equal((await detail(f, created.id)).sourceCurrent, true);
  await time(f, '2030-05-01');
  assert.equal((await detail(f, created.id)).sourceCurrent, true);
  await time(f, '2030-03-02');
  assert.equal((await detail(f, created.id)).sourceCurrent, false);
  await assert.rejects(
    command(f.admin, 'statement.confirm', {
      ...created,
      reason: 'Must recalculate new sources',
      idempotencyKey: randomUUID(),
    }),
    /changed|recalculate/i
  );
  assert.equal((await detail(f, created.id)).status, 'draft');
});

test('quantity employee history only exposes confirmed facts and preserves frozen rates after later publication', async () => {
  const f = await fixture();
  await time(f);
  const published = await publish(f),
    created = await draft(f);
  await assert.rejects(get(f.worker, { view: 'statement', id: created.id }));
  await command(f.admin, 'statement.confirm', {
    ...created,
    reason: 'Private manager note',
    idempotencyKey: randomUUID(),
  });
  await publish(
    f,
    {
      ...definition(),
      effectiveFrom: '2030-04-01',
      rate: { currency: 'SGD', minorUnits: 999, per: fraction(1) },
    },
    published
  );
  const shown = (await get(f.worker, {
    view: 'statement',
    id: created.id,
  })) as WorkQuantityStatement;
  assert.equal(shown.status, 'confirmed');
  assert.equal(shown.reason, null);
  assert.equal(shown.preview.allowances[0].rate?.minorUnits, 125);
  assert.equal(shown.canConfirm, false);
  assert.equal(shown.canCancel, false);
  assert.equal(JSON.stringify(shown).includes('Private manager note'), false);
});
