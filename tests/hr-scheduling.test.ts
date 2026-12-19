import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, inArray, sql } from 'drizzle-orm';

import type {
  SchedulePreview,
  ScheduleShiftDefinition,
} from '../src/config/hr/scheduling';
import {
  applyD1Migrations,
  d1MigrationStatements,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-scheduling-'));
const rosterIntegration = process.env.HR_ROSTER_LEAVE_TEST_GATE === '1';
const migrationChain =
  rosterIntegration && process.env.HR_YEAR_MIGRATION_CHAIN === '1';
let rosterSchemaDir: string | undefined;
if (rosterIntegration && !migrationChain) {
  // Isolated candidate schema, never a migration or a production database.
  rosterSchemaDir = await mkdtemp(
    join(process.cwd(), 'work', 'roster-integration-schema-')
  );
  await cp('src/config/db', join(rosterSchemaDir, 'db'), { recursive: true });
  const path = join(rosterSchemaDir, 'db', 'hr-leave-management-schema.ts');
  let source = await readFile(path, 'utf8');
  source = source
    .replace(
      `sql\`"calculation_mode"='fixed'\``,
      `sql\`"calculation_mode" in ('fixed','roster')\``
    )
    .replace(
      /check\(\s*'hr_leave_segment_business_date_disabled',\s*sql`"business_date" is null`\s*\)/,
      `check('hr_leave_segment_business_date_disabled', sql\`"business_date" is null or (length("business_date")=10 and date("business_date", '+0 days') is "business_date")\`)`
    );
  assert.ok(source.includes(`sql\`"calculation_mode" in ('fixed','roster')\``));
  assert.ok(
    source.includes(`date("business_date", '+0 days') is "business_date"`)
  );
  await writeFile(path, source);
}
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-scheduling-test-secret',
});
if (!migrationChain)
  execFileSync(
    process.execPath,
    [
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      `--schema=${rosterSchemaDir ? join(rosterSchemaDir, 'db', 'schema.sqlite.ts').replaceAll('\\', '/') : 'src/config/db/schema.sqlite.ts'}`,
      `--url=${process.env.DATABASE_URL}`,
      '--force',
    ],
    { stdio: 'pipe', env: process.env }
  );
if (rosterIntegration) {
  const { createClient } = await import('@libsql/client');
  const sqlite = createClient({ url: process.env.DATABASE_URL! });
  if (migrationChain) {
    await applyD1Migrations(sqlite);
    await sqlite.batch(
      d1MigrationStatements(
        await readFile(
          'migrations/candidates/0075_roster_storage_review.sql',
          'utf8'
        )
      ),
      'write'
    );
  }
  const proof = (
    await readFile('migrations/d1/0051_leave_roster_source_proof.sql', 'utf8')
  )
    .split('--> statement-breakpoint')
    .slice(1);
  const intervalTriggers = (
    await readFile(
      'tests/fixtures/roster-leave-multi-segment-candidate.sql',
      'utf8'
    )
  )
    .split('--> statement-breakpoint')
    .slice(2);
  const yearCandidate =
    process.env.HR_ROSTER_YEAR_CANDIDATE === '1'
      ? (
          await readFile(
            'migrations/candidates/0076_leave_year_allocation.sql',
            'utf8'
          )
        ).split('--> statement-breakpoint')
      : [];
  for (const statement of [
    ...(migrationChain ? [] : [...proof, ...intervalTriggers]),
    ...yearCandidate,
  ])
    await sqlite.execute(statement.trim());
  if (migrationChain && process.env.HR_ROSTER_YEAR_CANDIDATE === '1') {
    await sqlite.batch(
      d1MigrationStatements(
        await readFile(
          'migrations/candidates/0077_roster_cross_year_review.sql',
          'utf8'
        )
      ),
      'write'
    );
  }
  sqlite.close();
}
const d1 = process.env.HR_SCHEDULING_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user, session } = await import('../src/config/db/schema');
const { hrMembership, hrAssignment, hrPerson } =
  await import('../src/config/db/hr-core-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrLeaveSegment, hrLeaveManagedRequest, hrLeaveRosterSourceProof } =
  await import('../src/config/db/hr-leave-management-schema');
const { hrScheduleShift, hrScheduleAssignment, hrScheduleSnapshot } =
  await import('../src/config/db/hr-scheduling-schema');
const { createCompany, coreCommand, getContext, getWorkspace } =
  await import('../src/modules/hr/core');
const { getScheduling, scheduleCommand } =
  await import('../src/modules/hr/scheduling');
const { preparePreview, snapshotSourceGuards } =
  await import('../src/modules/hr/scheduling/preview');
const { prepareRosterLeaveSourceCandidate, compareRosterWithCurrentPolicy } =
  await import('../src/modules/hr/leave-management/roster-source-candidate');
const { prepareRosterPreviewCandidate, preparePreview: prepareLeavePreview } =
  await import('../src/modules/hr/leave-management/preview');
const {
  leaveManagementCommand,
  balances: leaveBalances,
  configuration: leaveConfiguration,
} = await import('../src/modules/hr/leave-management');
const { managedSubmit } =
  await import('../src/modules/hr/leave-management/requests');
const { prepareRosterOverlapProofs, noOverlappingLeave } =
  await import('../src/modules/hr/leave-management/overlap');
const { companyGuard: leaveCompanyGuard } =
  await import('../src/modules/hr/leave-management/shared');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
const { operationsCommand } = await import('../src/modules/hr/operations');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
  if (rosterSchemaDir)
    await rm(rosterSchemaDir, { recursive: true, force: true });
});
const rounding = {
  minimumMinutes: 15,
  roundingMinutes: 15 as const,
  rounding: 'floor' as const,
};
const def: ScheduleShiftDefinition = {
  code: 'DAY',
  name: 'Synthetic day shift',
  enabled: true,
  validFrom: '2035-01-01',
  validUntil: '2035-12-31',
  days: Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    dayType: 'work',
    startMinute: 540,
    endMinute: 1020,
    breaks: [{ startMinute: 720, endMinute: 780 }],
  })),
  earlyOvertime: rounding,
  lateOvertime: rounding,
  restDay: rounding,
  publicHoliday: rounding,
  lateGraceMinutes: 5,
  earlyLeaveGraceMinutes: 5,
  graceMode: 'anomaly_only',
  maxWorkMinutes: 720,
};
async function fixture(definition = def) {
  const ids = {
    admin: randomUUID(),
    worker: randomUUID(),
    other: randomUUID(),
    foreman: randomUUID(),
    finance: randomUUID(),
  };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@schedule.example.test` });
  const company = await createCompany(ids.admin, {
      name: 'Synthetic scheduling company',
    }),
    admin = await getContext(ids.admin, company.id);
  const p = await coreCommand(admin, 'person.save', {
      fullName: 'Schedule employee',
      status: 'active',
    }),
    other = await coreCommand(admin, 'person.save', {
      fullName: 'Other employee',
      status: 'active',
    });
  for (const [key, role, personId] of [
    ['worker', 'employee', p.id],
    ['other', 'employee', other.id],
    ['foreman', 'foreman', null],
    ['finance', 'finance', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[key]}@schedule.example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker, company.id),
    otherCtx = await getContext(ids.other, company.id),
    foreman = await getContext(ids.foreman, company.id),
    finance = await getContext(ids.finance, company.id);
  const site = await coreCommand(admin, 'site.save', {
      name: 'Synthetic site',
    }),
    scope = await coreCommand(admin, 'assignment.save', {
      personId: p.id,
      siteId: site.id,
      foremanUserId: ids.foreman,
      startOn: '2035-06-10',
      endOn: '2035-06-20',
    });
  const shift = (await scheduleCommand(admin, 'shift.save', {
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(admin, 'shift.publish', {
    id: shift.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return {
    ids,
    company,
    admin,
    p,
    other,
    worker,
    otherCtx,
    foreman,
    finance,
    site,
    scope,
    shift,
  };
}
const command = async (
  f: Awaited<ReturnType<typeof fixture>>,
  action: string,
  data: Record<string, unknown>
) =>
  scheduleCommand(f.admin, action, {
    ...data,
    idempotencyKey: randomUUID(),
  }) as Promise<{ id: string }>;
const assign = (
  f: Awaited<ReturnType<typeof fixture>>,
  startOn = '2035-06-01',
  endOn = '2035-06-30'
) =>
  command(f, 'assignment.save', {
    personId: f.p.id,
    shiftId: f.shift.id,
    startOn,
    endOn,
  });
const input = (
  f: Awaited<ReturnType<typeof fixture>>,
  businessDate = '2035-06-15'
) => ({
  personId: f.p.id,
  businessDate,
  observed: [{ startMinute: 540, endMinute: 1020 }],
  actualBreaks: [],
  earlyOvertimeConfirmed: false,
  lateOvertimeConfirmed: false,
});
const preview = async (
  f: Awaited<ReturnType<typeof fixture>>,
  data = input(f),
  ctx = f.admin
) => (await scheduleCommand(ctx, 'preview', data)) as SchedulePreview;

test('internal roster leave candidate resolves actual overnight source and fails after schedule change', async () => {
  const night: ScheduleShiftDefinition = {
    ...def,
    code: 'NIGHT',
    name: 'Synthetic overnight shift',
    days: def.days.map((day) => ({
      ...day,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [{ startMinute: 1380, endMinute: 1410 }],
    })),
  };
  const f = await fixture(night);
  const assignment = await assign(f);
  const days = [{ businessDate: '2035-06-15', eligibility: 'charge' as const }];
  const candidate = await prepareRosterLeaveSourceCandidate(f.worker, days, {
    unit: 'day',
  });
  assert.deepEqual(candidate.segments, [
    {
      date: '2035-06-15',
      startMinute: 1320,
      endMinute: 1380,
      chargeMinutes: 60,
    },
    {
      date: '2035-06-15',
      startMinute: 1410,
      endMinute: 1440,
      chargeMinutes: 30,
    },
    { date: '2035-06-16', startMinute: 0, endMinute: 360, chargeMinutes: 360 },
  ]);
  assert.deepEqual(
    candidate.sourceSegments.map((s) => [s.date, s.businessDate]),
    [
      ['2035-06-15', '2035-06-15'],
      ['2035-06-15', '2035-06-15'],
      ['2035-06-16', '2035-06-15'],
    ]
  );
  assert.deepEqual(candidate.sourceSnapshot, {
    version: 2,
    source: 'roster',
    sourceFingerprint: candidate.fingerprint,
    intervals: candidate.sourceSegments,
  });
  assert.ok(Object.isFrozen(candidate.sourceSnapshot));
  assert.ok(Object.isFrozen(candidate.sourceSnapshot.intervals));
  assert.ok(candidate.sourceSnapshot.intervals.every(Object.isFrozen));
  await atomic(() => candidate.rosterGuards());
  await assert.rejects(
    () => prepareRosterLeaveSourceCandidate(f.otherCtx, days, { unit: 'day' }),
    /resolved roster/i
  );
  await command(f, 'assignment.cancel', {
    id: assignment.id,
    version: 1,
    reason: 'Changed after candidate',
  });
  await assert.rejects(
    () => atomic(() => candidate.rosterGuards()),
    /Schedule changed/
  );
  await assert.rejects(
    () => prepareRosterLeaveSourceCandidate(f.worker, days, { unit: 'day' }),
    /resolved roster/i
  );
});
test(
  'roster policy remains tenant-scoped draft and cannot be published with the gate off',
  { skip: rosterIntegration },
  async () => {
    const f = await fixture(),
      foreign = await fixture();
    const definition = {
      code: 'ROSTER-DRAFT',
      name: 'Roster draft',
      leaveType: 'annual',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: false,
      allowedUnits: ['day', 'half_day'],
      calculation: {
        mode: 'roster',
        publicHolidays: 'exclude',
        breaks: 'exclude',
        restDays: 'exclude',
        halfDay: 'paid_minutes',
        yearAttribution: 'natural_date',
      },
    };
    await assert.rejects(() =>
      leaveManagementCommand(f.worker, 'policy.save', {
        definition,
        idempotencyKey: randomUUID(),
      })
    );
    await assert.rejects(() =>
      leaveManagementCommand(f.admin, 'policy.save', {
        definition: { ...definition, allowedUnits: ['hours'] },
        idempotencyKey: randomUUID(),
      })
    );
    const saved = await leaveManagementCommand(f.admin, 'policy.save', {
      definition,
      idempotencyKey: randomUUID(),
    });
    const own = await leaveConfiguration(f.admin),
      other = await leaveConfiguration(foreign.admin);
    assert.deepEqual(
      own.policies.find((p: any) => p.id === saved.id)?.definition.calculation,
      definition.calculation
    );
    assert.equal(
      other.policies.some((p: any) => p.id === saved.id),
      false
    );
    assert.equal(
      (await leaveConfiguration(f.worker)).policies.some(
        (p: any) => p.id === saved.id
      ),
      false
    );
    await assert.rejects(
      () =>
        leaveManagementCommand(f.admin, 'policy.publish', {
          id: saved.id,
          version: 1,
          idempotencyKey: randomUUID(),
        }),
      /cannot be published/i
    );
    const { yearAttribution: _omittedYear, ...oldCalculation } =
      definition.calculation;
    await assert.rejects(
      () =>
        leaveManagementCommand(f.admin, 'policy.save', {
          id: saved.id,
          version: 1,
          definition: { ...definition, calculation: oldCalculation },
          idempotencyKey: randomUUID(),
        }),
      /updated configuration client/i
    );
    const { calculation: _removed, ...oldClientDefinition } = definition;
    await assert.rejects(
      () =>
        leaveManagementCommand(f.admin, 'policy.save', {
          id: saved.id,
          version: 1,
          definition: oldClientDefinition,
          idempotencyKey: randomUUID(),
        }),
      /updated configuration client/i
    );
    await leaveManagementCommand(f.admin, 'policy.save', {
      id: saved.id,
      version: 1,
      definition: {
        ...definition,
        calculation: { ...definition.calculation, yearAttribution: null },
      },
      idempotencyKey: randomUUID(),
    });
    assert.equal(
      (await leaveConfiguration(f.admin)).policies.find(
        (p: any) => p.id === saved.id
      )?.definition.calculation?.yearAttribution,
      null
    );
    await leaveManagementCommand(f.admin, 'policy.save', {
      id: saved.id,
      version: 2,
      definition: { ...definition, calculation: null },
      idempotencyKey: randomUUID(),
    });
    assert.equal(
      (await leaveConfiguration(f.admin)).policies.find(
        (p: any) => p.id === saved.id
      )?.definition.calculation,
      null
    );
  }
);

test(
  'isolated roster integration submits and approves real overnight leave exactly once',
  { skip: !rosterIntegration },
  async () => {
    const night: ScheduleShiftDefinition = {
      ...def,
      code: 'NIGHT-INT',
      name: 'Synthetic overnight integration',
      days: def.days.map((d) =>
        d.weekday === 7
          ? {
              ...d,
              dayType: 'rest',
              startMinute: null,
              endMinute: null,
              breaks: [],
            }
          : {
              ...d,
              startMinute: 1320,
              endMinute: 1800,
              breaks: [{ startMinute: 1380, endMinute: 1410 }],
            }
      ),
    };
    const f = await fixture(night);
    const { getAuth } = await import('../src/core/auth');
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const makeCookie = async (userId: string) => {
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(token)
        .digest('base64');
      return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    };
    const employeeCookie = await makeCookie(f.worker.userId),
      adminCookie = await makeCookie(f.admin.userId);
    const tenantFeatureIntegration =
      process.env.HR_ROSTER_TENANT_SETTING_TEST === '1';
    if (tenantFeatureIntegration) {
      const statements = (
        await readFile(
          'migrations/candidates/0075_roster_storage_review.sql',
          'utf8'
        )
      )
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) =>
          /^CREATE (TABLE|TRIGGER) hr_roster_leave_feature/i.test(s)
        );
      assert.equal(statements.length, 4);
      for (const statement of statements) await db().run(sql.raw(statement));
    }
    const { GET: previewHttp } =
      await import('../src/routes/api/hr/leave-management');
    const { GET: listHttp, POST: leaveHttp } =
      await import('../src/routes/api/hr/mobile/leave');
    const originalAssignment = await assign(f);
    const workflow = await leaveManagementCommand(f.admin, 'workflow.save', {
      definition: {
        name: 'Integration',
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
    const rosterDefinition = {
      code: 'NIGHT',
      name: 'Night leave',
      leaveType: 'annual',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: false,
      allowedUnits: ['day', 'half_day'],
      calculation: {
        mode: 'roster',
        publicHolidays: 'include',
        breaks: 'exclude',
        restDays: 'exclude',
        halfDay: 'paid_minutes',
      },
    };
    const policy = await leaveManagementCommand(f.admin, 'policy.save', {
      definition: rosterDefinition,
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(f.admin, 'policy.publish', {
      id: policy.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(f.admin, 'calendar.save', {
      version: 0,
      definition: {
        timezone: 'Asia/Singapore',
        holidays: ['2035-06-15'],
        workingDates: [],
      },
      idempotencyKey: randomUUID(),
    });
    const excludeHolidayPolicy = await leaveManagementCommand(
      f.admin,
      'policy.save',
      {
        definition: {
          ...rosterDefinition,
          code: 'NIGHT-EXCL',
          calculation: {
            ...rosterDefinition.calculation,
            publicHolidays: 'exclude',
          },
        },
        idempotencyKey: randomUUID(),
      }
    );
    await leaveManagementCommand(f.admin, 'policy.publish', {
      id: excludeHolidayPolicy.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    if (tenantFeatureIntegration) {
      const { POST: featurePost } =
        await import('../src/routes/api/hr/leave-management');
      const capabilityUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'capabilities', formats: 'fixed-v1,roster-v2' })}`;
      const capability = async () =>
        (
          await (
            await previewHttp({
              request: new Request(capabilityUrl, {
                headers: { cookie: employeeCookie },
              }),
            })
          ).json()
        ).data;
      assert.equal((await capability()).roster.submit, false);
      const disabledUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'preview', leaveType: 'annual', policyId: policy.id, unit: 'day', startOn: '2035-06-15', endOn: '2035-06-15' })}`;
      assert.equal(
        (
          await previewHttp({
            request: new Request(disabledUrl, {
              headers: {
                cookie: employeeCookie,
                'X-WorkPass-Leave-Format': 'roster-v2',
              },
            }),
          })
        ).status,
        409
      );
      const disabledSubmit = await leaveHttp({
        request: new Request('http://localhost:3000/api/hr/mobile/leave', {
          method: 'POST',
          headers: {
            cookie: employeeCookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
            'X-WorkPass-Leave-Format': 'roster-v2',
          },
          body: JSON.stringify({
            companyId: f.company.id,
            action: 'submit',
            data: {
              leaveType: 'annual',
              policyId: policy.id,
              unit: 'day',
              startOn: '2035-06-15',
              endOn: '2035-06-15',
              reason: 'Synthetic',
              previewFingerprint: 'a'.repeat(64),
              idempotencyKey: randomUUID(),
            },
          }),
        }),
      });
      assert.equal(disabledSubmit.status, 409);
      const enabled = await featurePost({
        request: new Request('http://localhost:3000/api/hr/leave-management', {
          method: 'POST',
          headers: {
            cookie: adminCookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.company.id,
            action: 'rosterFeature.save',
            data: { enabled: true, version: 0 },
          }),
        }),
      });
      assert.equal(enabled.status, 200, await enabled.clone().text());
      assert.equal((await capability()).roster.submit, true);
    }
    const grantInput = {
      personId: f.p.id,
      policyId: policy.id,
      year: 2035,
      version: 0,
      minutes: 900,
      reason: 'Synthetic grant',
      idempotencyKey: randomUUID(),
    };
    await leaveManagementCommand(
      f.admin,
      'entitlement.adjust',
      grantInput,
      true
    );
    await assert.rejects(
      () => leaveManagementCommand(f.admin, 'entitlement.adjust', grantInput),
      /update your client/i
    );
    const input = {
      leaveType: 'annual',
      policyId: policy.id,
      unit: 'day',
      startOn: '2035-06-15',
      endOn: '2035-06-15',
    };
    const configUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'configuration' })}`;
    assert.equal(
      (
        await previewHttp({
          request: new Request(configUrl, {
            headers: { cookie: employeeCookie },
          }),
        })
      ).status,
      409
    );
    assert.equal(
      (
        await previewHttp({
          request: new Request(configUrl, {
            headers: {
              cookie: employeeCookie,
              'X-WorkPass-Leave-Format': 'roster-v2',
            },
          }),
        })
      ).status,
      200
    );
    const balanceUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'balances', year: '2035' })}`;
    assert.equal(
      (
        await previewHttp({
          request: new Request(balanceUrl, {
            headers: { cookie: employeeCookie },
          }),
        })
      ).status,
      409
    );
    const balanceV2 = await previewHttp({
      request: new Request(balanceUrl, {
        headers: {
          cookie: employeeCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(balanceV2.status, 200);
    assert.equal(
      (await balanceV2.json()).data.items.find(
        (item: any) => item.policyId === policy.id
      ).calculationMode,
      'roster'
    );
    await assert.rejects(
      () =>
        prepareLeavePreview(
          f.worker,
          { ...input, policyId: excludeHolidayPolicy.id },
          { rosterComparison: true, integrationSubmit: true }
        ),
      /no chargeable working time/i
    );
    await assert.rejects(
      () =>
        prepareLeavePreview(
          f.worker,
          { ...input, startOn: '2035-06-17', endOn: '2035-06-17' },
          { rosterComparison: true, integrationSubmit: true }
        ),
      /no chargeable working time/i
    );
    const initial = await prepareLeavePreview(f.worker, input, {
      rosterComparison: true,
      integrationSubmit: true,
    });
    assert.equal(initial.result.durationMinutes, 450);
    assert.equal(initial.result.canSubmit, true);
    assert.equal(initial.result.calculationMode, 'roster');
    assert.ok(
      initial.result.segments.every(
        (segment) => segment.businessDate === '2035-06-15'
      )
    );
    const previewUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'preview', ...input })}`;
    const previewOld = await previewHttp({
      request: new Request(previewUrl, { headers: { cookie: employeeCookie } }),
    });
    assert.equal((await previewOld.json()).data.canSubmit, false);
    const previewV2 = await previewHttp({
      request: new Request(previewUrl, {
        headers: {
          cookie: employeeCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    const previewData = (await previewV2.json()).data;
    assert.equal(previewData.calculationMode, 'roster');
    assert.equal(previewData.durationMinutes, 450);
    assert.ok(
      previewData.segments.every((s: any) => s.businessDate === '2035-06-15')
    );
    const postLeave = (
      cookie: string,
      action: string,
      data: unknown,
      v2: boolean
    ) =>
      leaveHttp({
        request: new Request('http://localhost:3000/api/hr/mobile/leave', {
          method: 'POST',
          headers: {
            cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
            ...(v2 ? { 'X-WorkPass-Leave-Format': 'roster-v2' } : {}),
          },
          body: JSON.stringify({ companyId: f.company.id, action, data }),
        }),
      });
    const half = await prepareLeavePreview(
      f.worker,
      { ...input, unit: 'half_day', halfDay: 'am' },
      { rosterComparison: true, integrationSubmit: true }
    );
    assert.equal(half.result.durationMinutes, 225);
    assert.equal(
      (await prepareLeavePreview(f.worker, input)).result.canSubmit,
      false
    );
    await assert.rejects(
      () =>
        leaveCommand(f.worker, 'submit', {
          ...input,
          reason: 'Synthetic old client',
          idempotencyKey: randomUUID(),
        }),
      /not enabled/i
    );
    await command(f, 'assignment.cancel', {
      id: originalAssignment.id,
      version: 1,
      reason: 'Synthetic change after preview',
    });
    const refreshedAssignment = await assign(f);
    await assert.rejects(
      () =>
        managedSubmit(
          f.worker,
          {
            ...input,
            reason: 'Synthetic stale leave',
            previewFingerprint: initial.result.previewFingerprint,
            idempotencyKey: randomUUID(),
          },
          true
        ),
      /changed|preview again/i
    );
    assert.equal(
      (await leaveBalances(f.worker, { year: 2035 }, true)).items[0]
        .reservedMinutes,
      0
    );
    const refreshed = await prepareLeavePreview(f.worker, input, {
      rosterComparison: true,
      integrationSubmit: true,
    });
    const submitInputs = [1, 2].map(() => ({
      ...input,
      reason: 'Synthetic leave',
      previewFingerprint: refreshed.result.previewFingerprint,
      idempotencyKey: randomUUID(),
    }));
    if (tenantFeatureIntegration) {
      const { hrRosterLeaveFeature } =
        await import('../src/config/db/hr-roster-feature-schema');
      const q = db(),
        originalBatch = q.batch;
      let changed = false;
      q.batch = async function (statements: any[]) {
        if (
          !changed &&
          statements.some(
            (s) =>
              typeof s?.toSQL === 'function' &&
              /insert into ["`]?hr_leave_request["`]?/i.test(s.toSQL().sql)
          )
        ) {
          changed = true;
          await q
            .update(hrRosterLeaveFeature)
            .set({
              enabled: false,
              version: 2,
              updatedBy: f.admin.userId,
              updatedAt: Date.now(),
            })
            .where(eq(hrRosterLeaveFeature.companyId, f.company.id));
        }
        return originalBatch.call(q, statements);
      };
      try {
        const stale = await postLeave(
          employeeCookie,
          'submit',
          { ...submitInputs[0], idempotencyKey: randomUUID() },
          true
        );
        assert.equal(stale.status, 409, await stale.clone().text());
      } finally {
        q.batch = originalBatch;
      }
      assert.equal(changed, true);
      assert.equal(
        (
          await db()
            .select()
            .from(hrLeaveRequest)
            .where(eq(hrLeaveRequest.companyId, f.company.id))
        ).length,
        0
      );
      const { saveRosterTenantSetting } =
        await import('../src/modules/hr/leave-management/roster-tenant-setting');
      assert.deepEqual(
        await saveRosterTenantSetting(f.admin, { enabled: true, version: 2 }),
        { enabled: true, version: 3 }
      );
    }
    const race = await Promise.all(
      submitInputs.map((data) =>
        postLeave(employeeCookie, 'submit', data, true)
      )
    );
    assert.equal(
      race.filter((r) => r.status === 200).length,
      1,
      `HTTP statuses: ${race.map((r) => r.status).join(',')}; bodies: ${(await Promise.all(race.map((r) => r.clone().text()))).join(' | ')}`
    );
    const request = (await race.find((r) => r.status === 200)!.json()).data as {
      id: string;
    };
    const winningInput = submitInputs[race.findIndex((r) => r.status === 200)];
    assert.equal(
      (await postLeave(employeeCookie, 'submit', winningInput, false)).status,
      409
    );
    const replay = await postLeave(
      employeeCookie,
      'submit',
      winningInput,
      true
    );
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).data.id, request.id);
    const managed = (
      await db()
        .select()
        .from(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, request.id))
    )[0];
    const segments = await db()
      .select()
      .from(hrLeaveSegment)
      .where(eq(hrLeaveSegment.requestId, request.id));
    assert.equal(managed.calculationMode, 'roster');
    // Retiring the last published roster policy must not strand an existing
    // request or permit a new submission. Use only this isolated database.
    const { hrLeavePolicy } =
      await import('../src/config/db/hr-leave-management-schema');
    const { discoverLeaveFormats } =
      await import('../src/modules/hr/leave-management/capabilities');
    await db()
      .update(hrLeavePolicy)
      .set({ isCurrent: false })
      .where(
        and(
          eq(hrLeavePolicy.companyId, f.company.id),
          inArray(hrLeavePolicy.id, [policy.id, excludeHolidayPolicy.id])
        )
      );
    try {
      const own = await discoverLeaveFormats(f.worker, 'fixed-v1,roster-v2');
      assert.equal(own.roster.read, true);
      assert.equal(own.roster.submit, false);
      assert.equal(own.selectedFormat, 'roster-v2');
      const historyUrl = `http://localhost:3000/api/hr/mobile/leave?${new URLSearchParams({ companyId: f.company.id, id: request.id })}`;
      assert.equal(
        (
          await listHttp({
            request: new Request(historyUrl, {
              headers: {
                cookie: employeeCookie,
                'X-WorkPass-Leave-Format': 'roster-v2',
              },
            }),
          })
        ).status,
        200
      );
      const unrelated = await discoverLeaveFormats(
        f.otherCtx,
        'fixed-v1,roster-v2'
      );
      assert.equal(unrelated.roster.read, false);
      const hr = await discoverLeaveFormats(f.admin, 'fixed-v1,roster-v2');
      assert.equal(
        'revocationReview' in hr.roster && hr.roster.revocationReview,
        true
      );
    } finally {
      await db()
        .update(hrLeavePolicy)
        .set({ isCurrent: true })
        .where(
          and(
            eq(hrLeavePolicy.companyId, f.company.id),
            inArray(hrLeavePolicy.id, [policy.id, excludeHolidayPolicy.id])
          )
        );
    }
    assert.equal(segments.length, 3);
    assert.ok(segments.every((s: any) => s.businessDate === '2035-06-15'));
    assert.ok(segments.some((s: any) => s.date === '2035-06-16'));
    assert.equal(
      (
        await db()
          .select()
          .from(hrLeaveRosterSourceProof)
          .where(eq(hrLeaveRosterSourceProof.requestId, request.id))
      ).length,
      1
    );
    await assert.rejects(
      () => getLeaveRequests(f.worker, { id: request.id }),
      /update your client/i
    );
    const v2List = await getLeaveRequests(f.worker, { id: request.id }, true);
    assert.equal(v2List.items[0].calculationMode, 'roster');
    assert.ok(
      v2List.items[0].segments?.every(
        (s: any) => s.businessDate === '2035-06-15'
      )
    );
    const listUrl = `http://localhost:3000/api/hr/mobile/leave?${new URLSearchParams({ companyId: f.company.id, id: request.id })}`;
    assert.equal(
      (
        await listHttp({
          request: new Request(listUrl, {
            headers: { cookie: employeeCookie },
          }),
        })
      ).status,
      409
    );
    const listV2 = await listHttp({
      request: new Request(listUrl, {
        headers: {
          cookie: employeeCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(listV2.status, 200);
    assert.equal((await listV2.json()).data.items[0].calculationMode, 'roster');
    const { mobileInbox, markMobileNoticeRead } =
      await import('../src/server/hr/mobile-inbox');
    await assert.rejects(() => mobileInbox(f.admin), /update your client/i);
    const inboxV2 = await mobileInbox(f.admin, {}, true);
    const notice = inboxV2.items.find(
      (item: any) => item.sourceType === 'leave' && item.sourceId === request.id
    );
    assert.equal(notice?.data.calculationMode, 'roster');
    const inboxRoute = (await import('../src/routes/api/hr/mobile/inbox'))
      .Route;
    const inboxHandlers = (inboxRoute.options as any).server.handlers;
    const inboxUrl = `http://localhost:3000/api/hr/mobile/inbox?companyId=${f.company.id}`;
    assert.equal(
      (
        await inboxHandlers.GET({
          request: new Request(inboxUrl, { headers: { cookie: adminCookie } }),
        })
      ).status,
      409
    );
    const inboxHttp = await inboxHandlers.GET({
      request: new Request(inboxUrl, {
        headers: {
          cookie: adminCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(inboxHttp.status, 200);
    assert.equal(
      (await inboxHttp.json()).data.items.find(
        (item: any) => item.sourceId === request.id
      )?.data.calculationMode,
      'roster'
    );
    const webNoticeRoute = (await import('../src/routes/api/hr/notifications'))
      .Route;
    const webNoticeHandlers = (webNoticeRoute.options as any).server.handlers;
    const webNoticeUrl = `http://localhost:3000/api/hr/notifications?companyId=${f.company.id}`;
    const webHeaders = {
      cookie: adminCookie,
      'X-WorkPass-Leave-Format': 'roster-v2',
    };
    assert.equal(
      (
        await webNoticeHandlers.GET({
          request: new Request(webNoticeUrl, {
            headers: { cookie: adminCookie },
          }),
        })
      ).status,
      409
    );
    const webView = await webNoticeHandlers.GET({
      request: new Request(webNoticeUrl, { headers: webHeaders }),
    });
    assert.equal(webView.status, 200);
    const webItem = (await webView.json()).data.items.find(
      (item: any) => item.sourceId === request.id
    );
    assert.equal(webItem?.data.calculationMode, 'roster');
    const sourceUrl =
      webNoticeUrl + '&source=' + encodeURIComponent(webItem.id);
    const source = await webNoticeHandlers.GET({
      request: new Request(sourceUrl, { headers: webHeaders }),
    });
    assert.equal(source.status, 200);
    assert.deepEqual((await source.json()).data, {
      type: 'leave_review',
      id: request.id,
    });
    const otherSource = await webNoticeHandlers.GET({
      request: new Request(sourceUrl, {
        headers: { ...webHeaders, cookie: employeeCookie },
      }),
    });
    assert.equal(otherSource.status, 404);
    const foreign = await fixture(night);
    const foreignCookie = await makeCookie(foreign.admin.userId);
    const foreignSource = await webNoticeHandlers.GET({
      request: new Request(
        `http://localhost:3000/api/hr/notifications?companyId=${foreign.company.id}&source=${encodeURIComponent(webItem.id)}`,
        { headers: { ...webHeaders, cookie: foreignCookie } }
      ),
    });
    assert.equal(foreignSource.status, 404);
    const read = await webNoticeHandlers.POST({
      request: new Request('http://localhost:3000/api/hr/notifications', {
        method: 'POST',
        headers: {
          ...webHeaders,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'read',
          data: { id: webItem.id },
        }),
      }),
    });
    assert.equal(read.status, 200);
    const oldEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.equal(
        (
          await webNoticeHandlers.GET({
            request: new Request(webNoticeUrl, { headers: webHeaders }),
          })
        ).status,
        409
      );
    } finally {
      process.env.NODE_ENV = oldEnv;
    }
    const { runNotificationSweep } =
      await import('../src/server/hr/notifications/sweep');
    const { hrNotificationDelivery } =
      await import('../src/config/db/hr-notification-schema');
    const { NOTIFICATION_KINDS } =
      await import('../src/config/hr/notification-types');
    const previousSendMode = process.env.NOTIFY_SEND_MODE;
    try {
      process.env.NOTIFY_SEND_MODE = 'disabled';
      const sweep = await runNotificationSweep();
      const adminSweep = sweep.find(
        (row) => row.companyId === f.company.id && row.userId === f.admin.userId
      );
      assert.ok(adminSweep && !('error' in adminSweep));
      assert.equal(adminSweep.mode, 'disabled');
      assert.equal(NOTIFICATION_KINDS.includes('leave' as any), false);
      const queued = await db()
        .select()
        .from(hrNotificationDelivery)
        .where(eq(hrNotificationDelivery.companyId, f.company.id));
      assert.equal(
        queued.some((row: any) => row.kind === 'leave'),
        false
      );
    } finally {
      if (previousSendMode === undefined) delete process.env.NOTIFY_SEND_MODE;
      else process.env.NOTIFY_SEND_MODE = previousSendMode;
    }
    await markMobileNoticeRead(f.admin, { id: notice!.id }, true);
    const { getLeaveManagement } =
      await import('../src/modules/hr/leave-management');
    await assert.rejects(
      () => getLeaveManagement(f.admin, { view: 'calendar', month: '2035-06' }),
      /update your client/i
    );
    const calendarV2: any = await getLeaveManagement(
      f.admin,
      { view: 'calendar', month: '2035-06' },
      true
    );
    assert.equal(
      calendarV2.items.find((item: any) => item.id === request.id)
        ?.calculationMode,
      'roster'
    );
    assert.ok(
      calendarV2.items
        .find((item: any) => item.id === request.id)
        ?.segments.every((s: any) => s.businessDate === '2035-06-15')
    );
    const calendarUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'calendar', month: '2035-06' })}`;
    assert.equal(
      (
        await previewHttp({
          request: new Request(calendarUrl, {
            headers: { cookie: adminCookie },
          }),
        })
      ).status,
      409
    );
    const calendarHttp = await previewHttp({
      request: new Request(calendarUrl, {
        headers: {
          cookie: adminCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(calendarHttp.status, 200);
    assert.equal(
      (await calendarHttp.json()).data.items.find(
        (item: any) => item.id === request.id
      ).calculationMode,
      'roster'
    );
    const { hrScheduleTeam, hrScheduleTeamMember } =
      await import('../src/config/db/hr-roster-schema');
    const partialTeam = randomUUID(),
      fullTeam = randomUUID(),
      teamNow = Date.now();
    for (const [id, code] of [
      [partialTeam, 'PARTIAL'],
      [fullTeam, 'FULL'],
    ]) {
      await db().insert(hrScheduleTeam).values({
        id,
        companyId: f.company.id,
        code,
        name: code,
        createdBy: f.ids.admin,
        createdAt: teamNow,
        updatedAt: teamNow,
      });
      await db()
        .insert(hrScheduleTeamMember)
        .values({
          id: randomUUID(),
          companyId: f.company.id,
          teamId: id,
          personId: f.p.id,
          startOn: '2035-06-15',
          endOn: id === partialTeam ? '2035-06-15' : '2035-06-16',
          reason: 'Synthetic',
          createdBy: f.ids.admin,
          createdAt: teamNow,
          updatedAt: teamNow,
        });
    }
    const teamUrl = (id: string) => `${calendarUrl}&teamId=${id}`;
    const teamHeaders = {
      cookie: adminCookie,
      'X-WorkPass-Leave-Format': 'roster-v2',
    };
    const partialCalendar = await previewHttp({
      request: new Request(teamUrl(partialTeam), { headers: teamHeaders }),
    });
    assert.equal(partialCalendar.status, 409);
    assert.ok(!(await partialCalendar.text()).includes('2035-06-16'));
    const fullCalendar = await previewHttp({
      request: new Request(teamUrl(fullTeam), { headers: teamHeaders }),
    });
    assert.equal(fullCalendar.status, 200);
    const fullItem = (await fullCalendar.json()).data.items.find(
      (item: any) => item.id === request.id
    );
    assert.ok(
      fullItem.segments.every(
        (s: any) =>
          fullItem.teamVisibleDates.includes(s.date) &&
          fullItem.teamVisibleDates.includes(s.businessDate)
      )
    );
    assert.equal(
      (
        await previewHttp({
          request: new Request(teamUrl(fullTeam), {
            headers: {
              cookie: employeeCookie,
              'X-WorkPass-Leave-Format': 'roster-v2',
            },
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await listHttp({
          request: new Request(listUrl, {
            headers: {
              cookie: employeeCookie,
              'X-WorkPass-Leave-Format': 'roster-v2,other',
            },
          }),
        })
      ).status,
      409
    );
    assert.equal(
      (
        await listHttp({
          request: new Request(listUrl, {
            headers: { 'X-WorkPass-Leave-Format': 'roster-v2' },
          }),
        })
      ).status,
      401
    );
    await assert.rejects(
      () => leaveBalances(f.worker, { year: 2035 }),
      /update your client/i
    );
    let balance = (await leaveBalances(f.worker, { year: 2035 }, true))
      .items[0];
    assert.equal(balance.calculationMode, 'roster');
    assert.equal(balance.reservedMinutes, 450);
    assert.equal(balance.usedMinutes, 0);
    await assert.rejects(
      () =>
        command(f, 'assignment.cancel', {
          id: refreshedAssignment.id,
          version: 1,
          reason: 'Conflicting roster change',
        }),
      /leave/i
    );
    await assert.rejects(() =>
      leaveCommand(f.worker, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'Self',
      })
    );
    assert.equal(
      (
        await postLeave(
          employeeCookie,
          'review',
          { id: request.id, version: 1, decision: 'approved', reason: 'Self' },
          true
        )
      ).status,
      403
    );
    await assert.rejects(() =>
      leaveCommand(f.otherCtx, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'Other employee',
      })
    );
    const foreignCompany = await createCompany(f.ids.other, {
      name: 'Synthetic foreign tenant',
    });
    const foreignAdmin = await getContext(f.ids.other, foreignCompany.id);
    await assert.rejects(() =>
      leaveCommand(foreignAdmin, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'Foreign tenant',
      })
    );
    balance = (await leaveBalances(f.worker, { year: 2035 }, true)).items[0];
    assert.equal(balance.reservedMinutes, 450);
    assert.equal(balance.usedMinutes, 0);
    assert.equal(
      (
        await postLeave(
          adminCookie,
          'review',
          {
            id: request.id,
            version: 1,
            decision: 'approved',
            reason: 'Old client',
          },
          false
        )
      ).status,
      409
    );
    const decisions = await Promise.all(
      [1, 2].map(() =>
        postLeave(
          adminCookie,
          'review',
          {
            id: request.id,
            version: 1,
            decision: 'approved',
            reason: 'Synthetic approval',
          },
          true
        )
      )
    );
    assert.equal(decisions.filter((r) => r.status === 200).length, 1);
    assert.equal(
      (
        await db()
          .select()
          .from(hrLeaveRequest)
          .where(eq(hrLeaveRequest.id, request.id))
      )[0].status,
      'approved'
    );
    const { prepareRevocationRefund } =
      await import('../src/modules/hr/leave-entitlements/revocations');
    const approvedLeave = (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, request.id))
    )[0];
    await assert.rejects(
      () => prepareRevocationRefund(f.admin, approvedLeave),
      /update your client/i
    );
    balance = (await leaveBalances(f.worker, { year: 2035 }, true)).items[0];
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 450);
    const adjacentTime = await operationsCommand(f.admin, 'time.save', {
      personId: f.p.id,
      siteId: f.site.id,
      date: '2035-06-16',
      startTime: '06:00',
      endTime: '07:00',
      normalMinutes: 60,
      otMinutes: 0,
    });
    await operationsCommand(f.admin, 'time.submit', {
      id: adjacentTime.id,
      version: 1,
    });
    const overnightTimeSegment = segments.find(
      (s: any) => s.date === '2035-06-16'
    )!;
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-16' })
      .where(eq(hrLeaveSegment.id, overnightTimeSegment.id));
    await assert.rejects(
      () =>
        operationsCommand(f.admin, 'time.approve', {
          id: adjacentTime.id,
          version: 2,
        }),
      /source changed|overlap/i
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-15' })
      .where(eq(hrLeaveSegment.id, overnightTimeSegment.id));
    await operationsCommand(f.admin, 'time.approve', {
      id: adjacentTime.id,
      version: 2,
    });
    const conflictTime = await operationsCommand(f.admin, 'time.save', {
      personId: f.p.id,
      siteId: f.site.id,
      date: '2035-06-16',
      startTime: '05:00',
      endTime: '05:59',
      normalMinutes: 59,
      otMinutes: 0,
    });
    await operationsCommand(f.admin, 'time.submit', {
      id: conflictTime.id,
      version: 1,
    });
    await assert.rejects(
      () =>
        operationsCommand(f.admin, 'time.approve', {
          id: conflictTime.id,
          version: 2,
        }),
      /overlap/i
    );
    await assert.rejects(
      () =>
        managedSubmit(
          f.worker,
          {
            ...input,
            reason: 'Synthetic actual overlap',
            previewFingerprint: refreshed.result.previewFingerprint,
            idempotencyKey: randomUUID(),
          },
          true
        ),
      /overlap/i
    );
    const adjacentInput = {
      ...input,
      startOn: '2035-06-16',
      endOn: '2035-06-16',
    };
    const adjacentPreview = await prepareLeavePreview(f.worker, adjacentInput, {
      rosterComparison: true,
      integrationSubmit: true,
    });
    // A roster request inserted after a transaction's preflight is not in its
    // verified ID set and must remain blocked, even if it is non-overlapping.
    const unknownGuard = noOverlappingLeave(
      f.worker,
      f.p.id,
      adjacentInput.startOn,
      adjacentInput.endOn,
      adjacentPreview.result.segments,
      []
    );
    const unknownResult = await db().all(
      sql`select case when ${unknownGuard} then 1 else 0 end as ok`
    );
    assert.equal(Number(unknownResult[0].ok), 0);
    const overnight = segments.find((s: any) => s.date === '2035-06-16')!;
    const capturedProofs = await prepareRosterOverlapProofs(
      f.worker,
      f.p.id,
      adjacentInput.startOn,
      adjacentInput.endOn,
      adjacentPreview.result.segments
    );
    assert.equal(capturedProofs.length, 1);
    const overlapCheck = (startMinute: number) =>
      noOverlappingLeave(
        f.worker,
        f.p.id,
        '2035-06-16',
        '2035-06-16',
        [
          {
            date: '2035-06-16',
            startMinute,
            endMinute: 420,
            chargeMinutes: 420 - startMinute,
          },
        ],
        capturedProofs.map((p) => p.id)
      );
    await atomic(() => [
      ...capturedProofs.map((p) => p.guard),
      leaveCompanyGuard(f.worker, overlapCheck(360), 'overlap', 'uen'),
    ]);
    await assert.rejects(
      () =>
        atomic(() => [
          ...capturedProofs.map((p) => p.guard),
          leaveCompanyGuard(f.worker, overlapCheck(359), 'overlap', 'uen'),
        ]),
      /overlap/i
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-16' })
      .where(eq(hrLeaveSegment.id, overnight.id));
    await assert.rejects(
      () => getLeaveRequests(f.worker, { id: request.id }, true),
      /segments are incomplete/i
    );
    await assert.rejects(
      () =>
        getLeaveManagement(
          f.admin,
          { view: 'calendar', month: '2035-06' },
          true
        ),
      /segments are incomplete/i
    );
    await assert.rejects(
      () => atomic(() => capturedProofs.map((proof) => proof.guard)),
      /source changed/i
    );
    await assert.rejects(
      () =>
        managedSubmit(
          f.worker,
          {
            ...adjacentInput,
            reason: 'Synthetic corrupted source',
            previewFingerprint: adjacentPreview.result.previewFingerprint,
            idempotencyKey: randomUUID(),
          },
          true
        ),
      /source changed|overlap/i
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-15' })
      .where(eq(hrLeaveSegment.id, overnight.id));
    // Fault injection in the isolated DB: a roster row with no immutable proof
    // must never be accepted as a basis for the precise overlap exemption.
    const forgedId = randomUUID();
    const originalRequest = (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, request.id))
    )[0];
    await db()
      .insert(hrLeaveRequest)
      .values({ ...originalRequest, id: forgedId, status: 'pending' });
    await db()
      .insert(hrLeaveManagedRequest)
      .values({ ...managed, requestId: forgedId });
    for (const segment of segments)
      await db()
        .insert(hrLeaveSegment)
        .values({ ...segment, id: randomUUID(), requestId: forgedId });
    await assert.rejects(
      () =>
        managedSubmit(
          f.worker,
          {
            ...adjacentInput,
            reason: 'Synthetic missing proof',
            previewFingerprint: adjacentPreview.result.previewFingerprint,
            idempotencyKey: randomUUID(),
          },
          true
        ),
      /source changed|overlap/i
    );
    await db()
      .delete(hrLeaveSegment)
      .where(eq(hrLeaveSegment.requestId, forgedId));
    await db()
      .delete(hrLeaveManagedRequest)
      .where(eq(hrLeaveManagedRequest.requestId, forgedId));
    await db().delete(hrLeaveRequest).where(eq(hrLeaveRequest.id, forgedId));
    const nextRace = await Promise.allSettled(
      [1, 2].map(() =>
        managedSubmit(
          f.worker,
          {
            ...adjacentInput,
            reason: 'Synthetic withdrawal',
            previewFingerprint: adjacentPreview.result.previewFingerprint,
            idempotencyKey: randomUUID(),
          },
          true
        )
      )
    );
    assert.equal(nextRace.filter((r) => r.status === 'fulfilled').length, 1);
    const pending = (
      nextRace.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{
        id: string;
      }>
    ).value;
    assert.ok(pending);
    assert.equal(
      (await leaveBalances(f.worker, { year: 2035 }, true)).items[0]
        .reservedMinutes,
      450
    );
    await assert.rejects(
      () => leaveCommand(f.worker, 'cancel', { id: pending.id, version: 1 }),
      /update your client/i
    );
    await leaveCommand(
      f.worker,
      'cancel',
      { id: pending.id, version: 1 },
      true
    );
    const afterCancel = (await leaveBalances(f.worker, { year: 2035 }, true))
      .items[0];
    assert.equal(afterCancel.reservedMinutes, 0);
    assert.equal(afterCancel.usedMinutes, 450);
    assert.equal(
      (
        await db()
          .select()
          .from(hrLeaveRosterSourceProof)
          .where(eq(hrLeaveRosterSourceProof.requestId, pending.id))
      ).length,
      1
    );
    const halfInput = {
      ...input,
      startOn: '2035-06-18',
      endOn: '2035-06-18',
      unit: 'half_day',
      halfDay: 'am',
    };
    const halfPreview = await prepareLeavePreview(f.worker, halfInput, {
      rosterComparison: true,
      integrationSubmit: true,
    });
    assert.equal(halfPreview.result.durationMinutes, 225);
    const halfRequest = await managedSubmit(
      f.worker,
      {
        ...halfInput,
        reason: 'Synthetic half shift',
        previewFingerprint: halfPreview.result.previewFingerprint,
        idempotencyKey: randomUUID(),
      },
      true
    );
    assert.ok(halfRequest);
    await leaveCommand(
      f.admin,
      'review',
      {
        id: halfRequest.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic half approval',
      },
      true
    );
    const halfBalance = (await leaveBalances(f.worker, { year: 2035 }, true))
      .items[0];
    assert.equal(halfBalance.reservedMinutes, 0);
    assert.equal(halfBalance.usedMinutes, 675);
    const revision = await leaveManagementCommand(f.admin, 'policy.save', {
      id: policy.id,
      version: 2,
      definition: {
        ...rosterDefinition,
        calculation: {
          ...rosterDefinition.calculation,
          publicHolidays: 'exclude',
        },
      },
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(f.admin, 'policy.publish', {
      id: revision.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const frozen = (
      await db()
        .select()
        .from(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, request.id))
    )[0];
    assert.equal(
      JSON.parse(frozen.snapshotJson).definition.calculation.publicHolidays,
      'include'
    );
    assert.equal(JSON.parse(frozen.snapshotJson).policyRevision, 1);
    await assert.rejects(
      () =>
        prepareLeavePreview(
          f.worker,
          { ...input, policyId: revision.id },
          { rosterComparison: true, integrationSubmit: true }
        ),
      /no chargeable working time/i
    );
    const unsafeBasis = await leaveManagementCommand(f.admin, 'policy.save', {
      id: revision.id,
      version: 2,
      definition: { ...rosterDefinition, calculation: null },
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      () =>
        leaveManagementCommand(f.admin, 'policy.publish', {
          id: unsafeBasis.id,
          version: 1,
          idempotencyKey: randomUUID(),
        }),
      /cannot change its calculation basis/i
    );
    const { GET: entitlementGet, POST: entitlementPost } =
      await import('../src/routes/api/hr/leave-entitlements');
    const postEntitlement = (
      cookie: string,
      action: string,
      data: unknown,
      v2: boolean
    ) =>
      entitlementPost({
        request: new Request(
          'http://localhost:3000/api/hr/leave-entitlements',
          {
            method: 'POST',
            headers: {
              cookie,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
              ...(v2 ? { 'X-WorkPass-Leave-Format': 'roster-v2' } : {}),
            },
            body: JSON.stringify({ companyId: f.company.id, action, data }),
          }
        ),
      });
    const revokeInput = {
      requestId: request.id,
      version: 2,
      reason: 'Synthetic return to work',
      idempotencyKey: randomUUID(),
    };
    assert.equal(
      (
        await postEntitlement(
          employeeCookie,
          'revocation.request',
          revokeInput,
          false
        )
      ).status,
      409
    );
    const revokeResponse = await postEntitlement(
      employeeCookie,
      'revocation.request',
      revokeInput,
      true
    );
    assert.equal(revokeResponse.status, 200);
    const revocation = (await revokeResponse.json()).data as {
      id: string;
      version: number;
    };
    assert.equal(
      (
        await postEntitlement(
          employeeCookie,
          'revocation.request',
          revokeInput,
          false
        )
      ).status,
      409
    );
    const revokeReplay = await postEntitlement(
      employeeCookie,
      'revocation.request',
      revokeInput,
      true
    );
    assert.equal(revokeReplay.status, 200);
    assert.equal((await revokeReplay.json()).data.id, revocation.id);
    const revokeUrl = `http://localhost:3000/api/hr/leave-entitlements?${new URLSearchParams({ companyId: f.company.id, view: 'revocation', id: revocation.id })}`;
    assert.equal(
      (
        await entitlementGet({
          request: new Request(revokeUrl, {
            headers: { cookie: employeeCookie },
          }),
        })
      ).status,
      409
    );
    const revokeDetail = await entitlementGet({
      request: new Request(revokeUrl, {
        headers: {
          cookie: employeeCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(revokeDetail.status, 200);
    const detail = (await revokeDetail.json()).data;
    assert.equal(detail.calculationMode, 'roster');
    assert.equal(detail.coverageMinutes, 450);
    assert.equal(
      detail.segments.reduce((n: number, s: any) => n + s.chargeMinutes, 0),
      detail.coverageMinutes
    );
    assert.ok(detail.segments.some((s: any) => s.date !== s.businessDate));
    const receiptUrl = `http://localhost:3000/api/hr/leave-entitlements?${new URLSearchParams({ companyId: f.company.id, view: 'receipt', requestKey: revokeInput.idempotencyKey })}`;
    assert.equal(
      (
        await entitlementGet({
          request: new Request(receiptUrl, {
            headers: { cookie: employeeCookie },
          }),
        })
      ).status,
      409
    );
    assert.equal(
      (
        await entitlementGet({
          request: new Request(receiptUrl, {
            headers: {
              cookie: employeeCookie,
              'X-WorkPass-Leave-Format': 'roster-v2',
            },
          }),
        })
      ).status,
      200
    );
    const revokeListUrl = `http://localhost:3000/api/hr/leave-entitlements?${new URLSearchParams({ companyId: f.company.id, view: 'revocations', scope: 'review' })}`;
    assert.equal(
      (
        await entitlementGet({
          request: new Request(revokeListUrl, {
            headers: { cookie: adminCookie },
          }),
        })
      ).status,
      409
    );
    const revokeList = await entitlementGet({
      request: new Request(revokeListUrl, {
        headers: {
          cookie: adminCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(revokeList.status, 200);
    const listedRevocation = (await revokeList.json()).data.items.find(
      (item: any) => item.id === revocation.id
    );
    assert.equal(listedRevocation.calculationMode, 'roster');
    assert.deepEqual(listedRevocation.segments, detail.segments);
    assert.equal(listedRevocation.coverageMinutes, detail.coverageMinutes);
    const hrUser = randomUUID();
    await db()
      .insert(user)
      .values({
        id: hrUser,
        name: hrUser,
        email: `${hrUser}@schedule.example.test`,
      });
    await coreCommand(f.admin, 'member.save', {
      email: `${hrUser}@schedule.example.test`,
      role: 'hr',
      personId: null,
    });
    const { hrTenantRolePolicy } =
      await import('../src/config/db/hr-tenant-templates-schema');
    await db().insert(hrTenantRolePolicy).values({
      id: randomUUID(),
      companyId: f.company.id,
      role: 'hr',
      permissionsJson: '[]',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const hrContext = await getContext(hrUser, f.company.id);
    assert.ok(hrContext.permissions.includes('leave.entitlement'));
    assert.ok(!hrContext.permissions.includes('leave.approve'));
    const hrCookie = await makeCookie(hrUser);
    const hrList = await entitlementGet({
      request: new Request(revokeListUrl, {
        headers: { cookie: hrCookie, 'X-WorkPass-Leave-Format': 'roster-v2' },
      }),
    });
    assert.equal(hrList.status, 200);
    assert.equal(
      (await hrList.json()).data.items.find(
        (item: any) => item.id === revocation.id
      ).canReview,
      true
    );
    await db()
      .update(hrMembership)
      .set({ active: false })
      .where(
        and(
          eq(hrMembership.companyId, f.company.id),
          eq(hrMembership.userId, hrUser)
        )
      );
    assert.equal(
      (
        await entitlementGet({
          request: new Request(revokeListUrl, {
            headers: {
              cookie: hrCookie,
              'X-WorkPass-Leave-Format': 'roster-v2',
            },
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await postEntitlement(
          hrCookie,
          'revocation.review',
          {
            id: revocation.id,
            version: 1,
            decision: 'approved',
            reason: 'Revoked user',
            idempotencyKey: randomUUID(),
          },
          true
        )
      ).status,
      403
    );
    await db()
      .update(hrMembership)
      .set({ active: true })
      .where(
        and(
          eq(hrMembership.companyId, f.company.id),
          eq(hrMembership.userId, hrUser)
        )
      );
    const inboxRevocation = await mobileInbox(f.admin, {}, true);
    assert.equal(
      inboxRevocation.items.find(
        (item: any) =>
          item.sourceType === 'leave_revocation' &&
          item.sourceId === revocation.id
      )?.data.calculationMode,
      'roster'
    );
    const reviewRevoke = () => ({
      id: revocation.id,
      version: 1,
      decision: 'approved',
      reason: 'Synthetic review',
      idempotencyKey: randomUUID(),
    });
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-16' })
      .where(eq(hrLeaveSegment.id, overnight.id));
    assert.equal(
      (
        await postEntitlement(
          adminCookie,
          'revocation.review',
          reviewRevoke(),
          true
        )
      ).status,
      409
    );
    assert.equal(
      (
        await entitlementGet({
          request: new Request(revokeUrl, {
            headers: {
              cookie: employeeCookie,
              'X-WorkPass-Leave-Format': 'roster-v2',
            },
          }),
        })
      ).status,
      409
    );
    assert.equal(
      (await leaveBalances(f.worker, { year: 2035 }, true)).items[0]
        .usedMinutes,
      675
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-15' })
      .where(eq(hrLeaveSegment.id, overnight.id));
    assert.equal(
      (
        await postEntitlement(
          adminCookie,
          'revocation.review',
          reviewRevoke(),
          false
        )
      ).status,
      409
    );
    assert.equal(
      (
        await postEntitlement(
          employeeCookie,
          'revocation.review',
          reviewRevoke(),
          true
        )
      ).status,
      403
    );
    const revocationRace = await Promise.all(
      [1, 2].map(() =>
        postEntitlement(hrCookie, 'revocation.review', reviewRevoke(), true)
      )
    );
    assert.equal(
      revocationRace.filter((r) => r.status === 200).length,
      1,
      `revocation HTTP statuses: ${revocationRace.map((r) => r.status).join(',')}`
    );
    assert.equal(
      (await leaveBalances(f.worker, { year: 2035 }, true)).items[0]
        .usedMinutes,
      225
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrLeaveRequest)
          .where(eq(hrLeaveRequest.id, request.id))
      )[0].status,
      'cancelled'
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrLeaveRosterSourceProof)
          .where(eq(hrLeaveRosterSourceProof.requestId, request.id))
      ).length,
      1
    );
    // Real HTTP lot-funded roster: grant -> request -> review -> revocation.
    const fundedPolicy = await leaveManagementCommand(f.admin, 'policy.save', {
      definition: {
        ...rosterDefinition,
        code: 'NIGHT-FUNDED',
        funding: {
          kind: 'entitlement_lots',
          unit: 'minute',
          grantTicks: 0,
          grantStartOn: '2026-01-01',
          automaticExpiry: { kind: 'none' },
          carry: {
            enabled: false,
            ratioBasisPoints: 0,
            capTicks: 0,
            validMonths: 1,
            maxGenerations: 0,
          },
          manualSourceKind: 'manual_confirmation',
          electionGroup: 'test',
          applicabilityNote: 'Synthetic policy',
        },
      },
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(f.admin, 'policy.publish', {
      id: fundedPolicy.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const lotInput = {
      personId: f.p.id,
      policyId: fundedPolicy.id,
      ticks: 900,
      validFrom: '2035-01-01',
      expiresOn: null,
      source: { kind: 'manual_confirmation', reference: randomUUID() },
      applicabilityBasis: 'Synthetic eligibility',
      reason: 'Synthetic grant',
    };
    const lotPreviewResponse = await postEntitlement(
      adminCookie,
      'grant.preview',
      lotInput,
      true
    );
    assert.equal(
      lotPreviewResponse.status,
      200,
      await lotPreviewResponse.clone().text()
    );
    const lotPreview = (await lotPreviewResponse.json()).data;
    assert.equal(lotPreview.canConfirm, true, JSON.stringify(lotPreview));
    assert.equal(
      (
        await postEntitlement(
          adminCookie,
          'grant.confirm',
          {
            ...lotInput,
            fingerprint: lotPreview.fingerprint,
            idempotencyKey: randomUUID(),
          },
          true
        )
      ).status,
      200
    );
    const fundedInput = {
      ...input,
      policyId: fundedPolicy.id,
      startOn: '2035-06-22',
      endOn: '2035-06-22',
    };
    const fundedPreviewUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'preview', ...fundedInput })}`;
    const fundedPreviewResponse = await previewHttp({
      request: new Request(fundedPreviewUrl, {
        headers: {
          cookie: employeeCookie,
          'X-WorkPass-Leave-Format': 'roster-v2',
        },
      }),
    });
    assert.equal(fundedPreviewResponse.status, 200);
    const fundedPreview = (await fundedPreviewResponse.json()).data;
    assert.equal(
      fundedPreview.canSubmit,
      true,
      JSON.stringify(fundedPreview.blockers)
    );
    const fundedSubmit = await postLeave(
      employeeCookie,
      'submit',
      {
        ...fundedInput,
        reason: 'Synthetic funded roster',
        previewFingerprint: fundedPreview.previewFingerprint,
        fundingFingerprint: fundedPreview.funding.fingerprint,
        idempotencyKey: randomUUID(),
      },
      true
    );
    assert.equal(fundedSubmit.status, 200, await fundedSubmit.clone().text());
    const fundedRequest = (await fundedSubmit.json()).data;
    const { hrLeaveEntitlementLot } =
      await import('../src/config/db/hr-leave-entitlement-schema');
    const fundedLot = async () =>
      (
        await db()
          .select()
          .from(hrLeaveEntitlementLot)
          .where(
            and(
              eq(hrLeaveEntitlementLot.companyId, f.company.id),
              eq(hrLeaveEntitlementLot.policyId, fundedPolicy.id)
            )
          )
      )[0];
    assert.equal((await fundedLot()).reservedTicks, 450);
    const fundedReview = await postLeave(
      adminCookie,
      'review',
      {
        id: fundedRequest.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic approval',
      },
      true
    );
    assert.equal(fundedReview.status, 200, await fundedReview.clone().text());
    assert.equal((await fundedLot()).usedTicks, 450);
    assert.equal((await fundedLot()).reservedTicks, 0);
    const fundedRevoke = await postEntitlement(
      employeeCookie,
      'revocation.request',
      {
        requestId: fundedRequest.id,
        version: 2,
        reason: 'Synthetic return',
        idempotencyKey: randomUUID(),
      },
      true
    );
    assert.equal(fundedRevoke.status, 200, await fundedRevoke.clone().text());
    const fundedRevocation = (await fundedRevoke.json()).data;
    const fundedRefund = await postEntitlement(
      hrCookie,
      'revocation.review',
      {
        id: fundedRevocation.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic review',
        idempotencyKey: randomUUID(),
      },
      true
    );
    assert.equal(fundedRefund.status, 200, await fundedRefund.clone().text());
    assert.equal((await fundedLot()).usedTicks, 0);
    assert.equal((await fundedLot()).reservedTicks, 0);
    if (tenantFeatureIntegration) {
      const { POST: featurePost } =
        await import('../src/routes/api/hr/leave-management');
      const off = await featurePost({
        request: new Request('http://localhost:3000/api/hr/leave-management', {
          method: 'POST',
          headers: {
            cookie: adminCookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.company.id,
            action: 'rosterFeature.save',
            data: { enabled: false, version: 3 },
          }),
        }),
      });
      assert.equal(off.status, 200);
      const historicalUrl = `http://localhost:3000/api/hr/mobile/leave?${new URLSearchParams({ companyId: f.company.id, id: fundedRequest.id })}`;
      assert.equal(
        (
          await listHttp({
            request: new Request(historicalUrl, {
              headers: {
                cookie: employeeCookie,
                'X-WorkPass-Leave-Format': 'roster-v2',
              },
            }),
          })
        ).status,
        200
      );
    }
  }
);
const get = async (
  f: Awaited<ReturnType<typeof fixture>>,
  view: string,
  extra: Record<string, unknown> = {},
  ctx = f.admin
) =>
  getScheduling(ctx, {
    view,
    personId: f.p.id,
    month: '2035-06',
    ...extra,
  }) as Promise<any>;
const read = async (t: any, id: string) =>
  (await db().select().from(t).where(eq(t.id, id)))[0];

test('published shifts and existing assignments freeze their exact revision; copies never overwrite history', async () => {
  const f = await fixture(),
    a = await assign(f),
    old = await read(hrScheduleShift, f.shift.id);
  const next = await command(f, 'shift.save', {
    id: f.shift.id,
    version: 2,
    definition: {
      ...def,
      name: 'Revised shift',
      days: def.days.map((d) => ({ ...d, startMinute: 600 })),
    },
  });
  await command(f, 'shift.publish', { id: next.id, version: 1 });
  assert.equal(
    (await read(hrScheduleShift, f.shift.id)).definitionJson,
    old.definitionJson
  );
  assert.equal((await read(hrScheduleAssignment, a.id)).shiftId, f.shift.id);
  assert.equal((await get(f, 'month')).days[14].shiftRevision, 1);
  assert.equal((await preview(f)).plannedMinutes, 420);
  await assert.rejects(
    command(f, 'shift.save', { definition: def }),
    /Schedule changed|UNIQUE/
  );
  const visible = await get(f, 'shifts', { status: 'draft' }, f.worker);
  assert.equal(visible.total, 0);
});
test('a superseded shift revision cannot receive new or replacement assignments', async () => {
  const f = await fixture(),
    a = await assign(f, '2035-06-01', '2035-06-05');
  const next = await command(f, 'shift.save', {
    id: f.shift.id,
    version: 2,
    definition: { ...def, name: 'Revision two' },
  });
  await command(f, 'shift.publish', { id: next.id, version: 1 });
  const stale = await read(hrScheduleShift, f.shift.id);
  assert.equal(stale.status, 'published');
  assert.equal(!!stale.isCurrent, false);
  await assert.rejects(
    assign(f, '2035-06-10', '2035-06-12'),
    /enabled published shift/
  );
  await assert.rejects(
    command(f, 'assignment.replace', {
      id: a.id,
      version: 1,
      shiftId: f.shift.id,
      reason: 'Stale client',
    }),
    /enabled published shift/
  );
  assert.equal((await read(hrScheduleAssignment, a.id)).status, 'active');
  const fresh = await command(f, 'assignment.save', {
    personId: f.p.id,
    shiftId: next.id,
    startOn: '2035-06-10',
    endOn: '2035-06-12',
  });
  assert.equal((await read(hrScheduleAssignment, fresh.id)).shiftId, next.id);
});
test('concurrent overlapping schedules and concurrent replacements have one winner and preserve reasoned history', async () => {
  const f = await fixture();
  const attempts = await Promise.allSettled([assign(f), assign(f)]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  const a = (
    attempts.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{
      id: string;
    }>
  ).value;
  const other = await command(f, 'shift.save', {
    definition: { ...def, code: 'OTHER' },
    idempotencyKey: randomUUID(),
  });
  await command(f, 'shift.publish', { id: other.id, version: 1 });
  const replacements = await Promise.allSettled([
    command(f, 'assignment.replace', {
      id: a.id,
      version: 1,
      shiftId: other.id,
      reason: 'Confirmed replacement',
    }),
    command(f, 'assignment.replace', {
      id: a.id,
      version: 1,
      shiftId: other.id,
      reason: 'Another edit',
    }),
  ]);
  assert.equal(replacements.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await read(hrScheduleAssignment, a.id)).status, 'replaced');
  const fresh = (await get(f, 'assignments')).items[0];
  assert.equal(fresh.replacesId, a.id);
  assert.equal(fresh.startOn, '2035-06-01');
  assert.ok(fresh.reason);
  assert.equal((await get(f, 'assignments', {}, f.worker)).items[0].reason, '');
  await assert.rejects(
    command(f, 'assignment.replace', {
      id: fresh.id,
      version: 1,
      shiftId: other.id,
      reason: '',
    })
  );
  await command(f, 'assignment.cancel', {
    id: fresh.id,
    version: 1,
    reason: 'Schedule withdrawn',
  });
  assert.equal((await get(f, 'month')).days[14].status, 'unassigned');
  await assign(f, '2035-06-01', '2035-06-10');
  await assign(f, '2035-06-11', '2035-06-20');
});
test('company, bound identity and current supervisor date ranges constrain every schedule read and write', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await assign(f);
  await assert.rejects(
    command(f, 'assignment.save', {
      personId: foreign.p.id,
      shiftId: f.shift.id,
      startOn: '2035-07-01',
      endOn: '2035-07-02',
    }),
    /not found/
  );
  await assert.rejects(
    command(f, 'assignment.save', {
      personId: f.p.id,
      shiftId: foreign.shift.id,
      startOn: '2035-07-01',
      endOn: '2035-07-02',
    }),
    /not found/
  );
  await assert.rejects(get(f, 'month', {}, f.otherCtx), /not found/);
  await assert.rejects(get(f, 'month', {}, f.finance), /not permitted/);
  await assert.rejects(
    scheduleCommand(f.worker, 'assignment.cancel', {
      id: 'unknown',
      version: 1,
      reason: 'try',
      idempotencyKey: randomUUID(),
    }),
    /Permission denied/
  );
  const m = await get(f, 'month', {}, f.foreman);
  assert.equal(m.days[0].status, 'outside_scope');
  assert.equal(m.days[14].status, 'scheduled');
  assert.equal(m.days[25].assignmentId, null);
  const people = await get(f, 'people', {}, f.foreman);
  assert.equal(people.items.length, 1);
  assert.equal(people.items[0].id, f.p.id);
  await db()
    .update(hrMembership)
    .set({ personId: null })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(preview(f, input(f), f.worker), /Membership changed/);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.foreman.membershipId));
  await assert.rejects(get(f, 'month', {}, f.foreman), /Membership changed/);
});
test('overnight previews and month details require supervisor coverage of both actual calendar dates', async () => {
  const f = await fixture({
    ...def,
    days: def.days.map((d) => ({
      ...d,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [],
    })),
  });
  await assign(f);
  const m = await get(f, 'month', {}, f.foreman);
  assert.equal(m.days[19].status, 'outside_scope');
  assert.equal(m.days[18].status, 'scheduled');
  await assert.rejects(
    preview(
      f,
      {
        ...input(f, '2035-06-20'),
        observed: [{ startMinute: 1320, endMinute: 1800 }],
      },
      f.foreman
    ),
    /not found/
  );
  const owned = await preview(
    f,
    {
      ...input(f, '2035-06-20'),
      observed: [{ startMinute: 1320, endMinute: 1800 }],
    },
    f.worker
  );
  assert.equal(owned.netObservedMinutes, 480);
  const day = await fixture();
  await assign(day);
  await assert.rejects(
    preview(
      day,
      {
        ...input(day, '2035-06-20'),
        observed: [{ startMinute: 540, endMinute: 1500 }],
      },
      day.foreman
    ),
    /not found/
  );
});
test('empty or absent data is explicitly blocked, invalid definitions reject, and inactive employees cannot receive new schedules or snapshots', async () => {
  const f = await fixture();
  const missing = await preview(f);
  assert.equal(missing.buckets, null);
  assert.ok(missing.blockers.includes('no_assignment'));
  await assign(f);
  const empty = await preview(f, { ...input(f), observed: [] });
  assert.equal(empty.buckets, null);
  assert.ok(empty.blockers.includes('missing_observations'));
  await assert.rejects(
    command(f, 'shift.save', {
      definition: {
        ...def,
        code: 'BAD',
        days: def.days.map((d) => ({ ...d, endMinute: 500 })),
      },
    })
  );
  await assert.rejects(
    preview(f, {
      ...input(f),
      observed: [{ startMinute: 600, endMinute: 590 }],
    })
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.p.id));
  await assert.rejects(assign(f, '2035-07-01', '2035-07-02'), /inactive/);
  const p = await preview(f);
  assert.equal(p.canSaveSnapshot, false);
  await assert.rejects(
    command(f, 'snapshot.save', {
      input: input(f),
      expectedFingerprint: p.fingerprint,
    }),
    /blockers/
  );
  assert.equal(
    (await get(f, 'month', {}, f.worker)).days[14].status,
    'scheduled'
  );
});
test('saved simulation snapshots are idempotent immutable and never create attendance or expose management audit to finance', async () => {
  const f = await fixture();
  await assign(f);
  const p = await preview(f),
    key = randomUUID(),
    data = {
      input: input(f),
      expectedFingerprint: p.fingerprint,
      idempotencyKey: key,
    };
  const a = (await scheduleCommand(f.admin, 'snapshot.save', data)) as {
    id: string;
  };
  const replay = await scheduleCommand(f.admin, 'snapshot.save', data);
  assert.deepEqual(replay, a);
  await assert.rejects(
    scheduleCommand(f.admin, 'snapshot.save', {
      ...data,
      input: { ...data.input, lateOvertimeConfirmed: true },
    }),
    /Idempotency/
  );
  const saved = await read(hrScheduleSnapshot, a.id);
  await leaveManagementCommand(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2035-06-15'],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    command(f, 'snapshot.save', {
      input: input(f),
      expectedFingerprint: p.fingerprint,
    }),
    /Schedule changed/
  );
  assert.equal(
    (await read(hrScheduleSnapshot, a.id)).previewJson,
    saved.previewJson
  );
  const rows = await get(f, 'snapshots', {}, f.worker);
  assert.equal(rows.items[0].id, a.id);
  assert.equal(rows.items[0].status, 'preview');
  assert.equal(rows.items[0].preview.canSaveSnapshot, false);
  const workspace = await getWorkspace(f.finance);
  assert.equal(
    workspace.auditLogs.some((r: any) => r.entityType === 'scheduling'),
    false
  );
  const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.companyId, f.company.id))
    ).length,
    0
  );
});
test('M1 approved leave supplies only minimal intervals and blocks conflicting observed time without silently deleting work', async () => {
  const f = await fixture();
  await assign(f);
  const leave = await leaveCommand(f.worker, 'submit', {
    leaveType: 'sick',
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    reason: 'Private medical reason',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.admin, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Private approval',
  });
  const p = await preview(f, input(f), f.foreman);
  assert.ok(p.blockers.includes('approved_leave_overlap'));
  assert.equal(p.expectedMinutes, 0);
  assert.equal(p.netObservedMinutes, 420);
  assert.equal(p.source.approvedLeave[0].id, leave.id);
  const json = JSON.stringify(p);
  assert.ok(!json.includes('Private'));
  assert.ok(!json.includes('sick'));
  assert.ok(!json.includes('leaveType'));
  await assert.rejects(
    command(f, 'snapshot.save', {
      input: input(f),
      expectedFingerprint: p.fingerprint,
    }),
    /blockers/
  );
});
test('atomic snapshot source claims reject calendar, assignment, employee and newly approved leave changes after planning', async () => {
  for (const change of ['calendar', 'assignment', 'person', 'leave']) {
    const f = await fixture(),
      a = await assign(f),
      plan = await preparePreview(f.admin, input(f));
    if (change === 'calendar')
      await leaveManagementCommand(f.admin, 'calendar.save', {
        version: 0,
        definition: {
          timezone: 'Asia/Singapore',
          holidays: [],
          workingDates: ['2035-06-15'],
        },
        idempotencyKey: randomUUID(),
      });
    if (change === 'assignment')
      await command(f, 'assignment.cancel', {
        id: a.id,
        version: 1,
        reason: 'Changed after preview',
      });
    if (change === 'person')
      await db()
        .update(hrPerson)
        .set({ status: 'inactive' })
        .where(eq(hrPerson.id, f.p.id));
    if (change === 'leave') {
      const l = await leaveCommand(f.worker, 'submit', {
        leaveType: 'annual',
        startOn: '2035-06-15',
        endOn: '2035-06-15',
        reason: 'Synthetic leave',
        idempotencyKey: randomUUID(),
      });
      await leaveCommand(f.admin, 'review', {
        id: l.id,
        version: 1,
        decision: 'approved',
        reason: 'Approved after preview',
      });
    }
    await assert.rejects(
      () => atomic(() => snapshotSourceGuards(f.admin, plan)),
      /Schedule changed/
    );
    assert.equal((await get(f, 'snapshots')).total, 0);
  }
});
test('server pagination preserves scoped person and shift discovery rather than silently truncating candidates', async () => {
  const f = await fixture();
  for (let i = 0; i < 23; i++)
    await coreCommand(f.admin, 'person.save', {
      fullName: `Extra ${String(i).padStart(2, '0')}`,
      status: 'active',
    });
  const first = await get(f, 'people', { page: 1, pageSize: 20 }),
    second = await get(f, 'people', { page: 2, pageSize: 20 });
  assert.equal(first.total, 25);
  assert.equal(first.items.length, 20);
  assert.equal(second.items.length, 5);
  assert.equal(
    new Set([...first.items, ...second.items].map((r) => r.id)).size,
    25
  );
  const own = await get(f, 'people', {}, f.worker);
  assert.equal(own.total, 1);
  await assert.rejects(get(f, 'people', { pageSize: 51 }));
});
test('authenticated scheduling route refuses anonymous, cross-company and employee maintenance; preview remains a simulation', async () => {
  const f = await fixture();
  await assign(f);
  const { GET, POST } = await import('../src/routes/api/hr/scheduling'),
    { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.worker.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
      .name,
    cookie = `${cookieName}=${encodeURIComponent(token + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64'))}`;
  const url = `http://localhost:3000/api/hr/scheduling?companyId=${f.company.id}&view=month&month=2035-06`;
  assert.equal((await GET({ request: new Request(url) })).status, 401);
  const response = await GET({
    request: new Request(url, { headers: { cookie } }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const denied = await POST({
    request: new Request('http://localhost:3000/api/hr/scheduling', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        companyId: f.company.id,
        action: 'shift.save',
        data: { definition: def, idempotencyKey: randomUUID() },
      }),
    }),
  });
  assert.equal(denied.status, 403);
  const foreign = await fixture();
  assert.equal(
    (
      await GET({
        request: new Request(url.replace(f.company.id, foreign.company.id), {
          headers: { cookie },
        }),
      })
    ).status,
    403
  );
});

test('a real managed hourly leave uses its frozen segment rather than blocking the whole scheduled date', async () => {
  const f = await fixture();
  await assign(f);
  const workflow = await leaveManagementCommand(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic hourly approval',
      routes: [
        {
          name: 'Up to 450 minutes',
          leaveTypes: [],
          maxMinutes: 450,
          steps: [{ name: 'HR short', mode: 'any', approvers: { kind: 'hr' } }],
        },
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
      code: 'HOUR',
      name: 'Synthetic hourly leave',
      leaveType: 'annual',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5, 6, 7],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: false,
      allowedUnits: ['day', 'hours'],
    },
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'entitlement.adjust', {
    personId: f.p.id,
    policyId: policy.id,
    year: 2035,
    version: 0,
    minutes: 450,
    reason: 'Synthetic grant',
    idempotencyKey: randomUUID(),
  });
  const comparison = await compareRosterWithCurrentPolicy(f.worker, {
    leaveType: 'annual',
    policyId: policy.id,
    unit: 'hours',
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    startTime: '09:00',
    endTime: '17:00',
  });
  assert.equal(comparison.policyId, policy.id);
  assert.equal(comparison.fixedMinutes, 480);
  assert.equal(comparison.rosterMinutes, 420);
  assert.equal(comparison.rosterSegments.length, 2);
  assert.equal(comparison.policyFingerprint.length, 64);
  await atomic(() => comparison.rosterGuards());
  const rosterPreview = await prepareRosterPreviewCandidate(f.worker, {
    leaveType: 'annual',
    policyId: policy.id,
    unit: 'day',
    startOn: '2035-06-15',
    endOn: '2035-06-15',
  });
  const fixedPreview = await prepareLeavePreview(f.worker, {
    leaveType: 'annual',
    policyId: policy.id,
    unit: 'day',
    startOn: '2035-06-15',
    endOn: '2035-06-15',
  });
  await assert.rejects(() =>
    prepareLeavePreview(f.worker, {
      leaveType: 'annual',
      policyId: policy.id,
      unit: 'day',
      startOn: '2035-06-15',
      endOn: '2035-06-15',
      calculationMode: 'roster',
    })
  );
  if (!rosterIntegration)
    await assert.rejects(
      () =>
        managedSubmit(
          f.worker,
          {
            leaveType: 'annual',
            policyId: policy.id,
            unit: 'day',
            startOn: '2035-06-15',
            endOn: '2035-06-15',
            reason: 'Synthetic',
            idempotencyKey: randomUUID(),
          },
          true
        ),
      /not enabled/i
    );
  assert.equal(fixedPreview.result.durationMinutes, 480);
  assert.equal(fixedPreview.result.routeName, 'Default');
  assert.ok(
    fixedPreview.result.blockers.some((b) =>
      /insufficient leave balance/i.test(b)
    )
  );
  assert.equal(rosterPreview.result.durationMinutes, 420);
  assert.equal(rosterPreview.result.availableMinutes, 450);
  assert.ok(
    !rosterPreview.result.blockers.some((b) =>
      /insufficient leave balance/i.test(b)
    )
  );
  assert.equal(rosterPreview.result.routeName, 'Up to 450 minutes');
  assert.equal(rosterPreview.result.canSubmit, false);
  assert.match(
    rosterPreview.result.blockers.join(' '),
    /not enabled for submission/i
  );
  assert.equal(rosterPreview.rosterSource?.sourceSnapshot.intervals.length, 2);
  await atomic(() => rosterPreview.rosterSource!.rosterGuards());
  await assert.rejects(
    () =>
      prepareRosterPreviewCandidate(f.worker, {
        leaveType: 'annual',
        policyId: policy.id,
        unit: 'hours',
        startOn: '2035-06-15',
        endOn: '2035-06-15',
        startTime: '09:00',
        endTime: '10:00',
      }),
    /semantics are not enabled/i
  );
  const l = await leaveCommand(f.worker, 'submit', {
    leaveType: 'annual',
    policyId: policy.id,
    unit: 'hours',
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    startTime: '09:00',
    endTime: '10:00',
    reason: 'Synthetic hourly absence',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.admin, 'review', {
    id: l.id,
    version: 1,
    decision: 'approved',
    reason: 'Confirmed',
  });
  const clean = await preview(f, {
    ...input(f),
    observed: [{ startMinute: 600, endMinute: 1020 }],
  });
  assert.equal(clean.plannedMinutes, 420);
  assert.equal(clean.expectedMinutes, 360);
  assert.equal(clean.netObservedMinutes, 360);
  assert.equal(clean.buckets?.lateArrivalMinutes, 0);
  assert.equal(clean.blockers.length, 0);
  assert.deepEqual(clean.source.approvedLeave, [
    {
      id: l.id,
      version: 2,
      date: '2035-06-15',
      startMinute: 540,
      endMinute: 600,
    },
  ]);
  const conflict = await preview(f);
  assert.ok(conflict.blockers.includes('approved_leave_overlap'));
  assert.equal(conflict.buckets?.leaveOverlapMinutes, 60);
  // Synthetic future overnight representation: current public application
  // creation cannot put a segment outside its parent business-date range.
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: '2035-06-14', endOn: '2035-06-14' })
    .where(eq(hrLeaveRequest.id, l.id));
  const afterMidnight = await preview(f);
  assert.ok(afterMidnight.blockers.includes('approved_leave_overlap'));
  assert.equal(afterMidnight.source.approvedLeave[0]?.date, '2035-06-15');
  const plan = await preparePreview(f.admin, {
    ...input(f),
    observed: [{ startMinute: 600, endMinute: 1020 }],
  });
  await atomic(() => snapshotSourceGuards(f.admin, plan));
  // Exercise a 31-day managed record and many simultaneous records through
  // the same service and D1 batch guard, including full evidence payloads.
  const [baseRequest] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, l.id));
  const [baseManaged] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, l.id));
  const extraIds = Array.from({ length: 30 }, () => randomUUID());
  const requests = extraIds.map((id) => ({
    ...baseRequest,
    id,
    startOn: '2035-06-01',
    endOn: '2035-07-01',
  }));
  const managedRows = extraIds.map((requestId, i) => ({
    ...baseManaged,
    requestId,
    durationMinutes: i === 0 ? 31 * 60 : 60,
  }));
  const dateOf = (n: number) =>
    new Date(Date.UTC(2035, 5, 1 + n)).toISOString().slice(0, 10);
  const segmentRows = extraIds.flatMap((requestId, i) =>
    (i === 0
      ? Array.from({ length: 31 }, (_, n) => dateOf(n))
      : ['2035-06-15']
    ).map((date) => ({
      id: randomUUID(),
      companyId: f.company.id,
      requestId,
      date,
      startMinute: 540,
      endMinute: 600,
      chargeMinutes: 60,
    }))
  );
  for (let i = 0; i < requests.length; i += 4)
    await db()
      .insert(hrLeaveRequest)
      .values(requests.slice(i, i + 4));
  for (let i = 0; i < managedRows.length; i += 4)
    await db()
      .insert(hrLeaveManagedRequest)
      .values(managedRows.slice(i, i + 4));
  for (let i = 0; i < segmentRows.length; i += 10)
    await db()
      .insert(hrLeaveSegment)
      .values(segmentRows.slice(i, i + 10));
  const largePlan = await preparePreview(f.admin, {
    ...input(f),
    observed: [{ startMinute: 600, endMinute: 1020 }],
  });
  assert.equal(largePlan.leaves.length, 31);
  assert.equal(largePlan.allLeaveSegments.length, 61);
  await atomic(() => snapshotSourceGuards(f.admin, largePlan));
  await db()
    .delete(hrLeaveSegment)
    .where(inArray(hrLeaveSegment.requestId, extraIds));
  await db()
    .delete(hrLeaveManagedRequest)
    .where(inArray(hrLeaveManagedRequest.requestId, extraIds));
  await db().delete(hrLeaveRequest).where(inArray(hrLeaveRequest.id, extraIds));
  const [managedRecord] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, l.id));
  await db()
    .delete(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, l.id));
  await assert.rejects(
    () => atomic(() => snapshotSourceGuards(f.admin, plan)),
    /Schedule changed/
  );
  await assert.rejects(() => preview(f), /inconsistent segments/);
  const [segmentRecord] = await db()
    .select()
    .from(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, l.id));
  await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.requestId, l.id));
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: '2035-06-15', endOn: '2035-06-15' })
    .where(eq(hrLeaveRequest.id, l.id));
  await assert.rejects(() => preview(f), /inconsistent segments/);
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: '2035-06-14', endOn: '2035-06-14' })
    .where(eq(hrLeaveRequest.id, l.id));
  await db().insert(hrLeaveManagedRequest).values(managedRecord);
  await db().insert(hrLeaveSegment).values(segmentRecord);
  // A change outside the preview window must invalidate the whole managed
  // request even though its visible interval and request version are unchanged.
  const remoteSegmentId = randomUUID();
  await db().insert(hrLeaveSegment).values({
    id: remoteSegmentId,
    companyId: f.company.id,
    requestId: l.id,
    date: '2035-06-16',
    startMinute: 0,
    endMinute: 30,
    chargeMinutes: 30,
  });
  await assert.rejects(
    () => atomic(() => snapshotSourceGuards(f.admin, plan)),
    /Schedule changed/
  );
  await assert.rejects(() => preview(f), /inconsistent segments/);
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.id, remoteSegmentId));
  await db().insert(hrLeaveSegment).values({
    id: remoteSegmentId,
    companyId: f.company.id,
    requestId: l.id,
    date: '2035-06-16',
    startMinute: 0,
    endMinute: 30,
    chargeMinutes: 30,
  });
  await db()
    .update(hrLeaveManagedRequest)
    .set({ durationMinutes: 90 })
    .where(eq(hrLeaveManagedRequest.requestId, l.id));
  await assert.rejects(
    () => atomic(() => snapshotSourceGuards(f.admin, plan)),
    /Schedule changed/
  );
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.id, remoteSegmentId));
  await db()
    .update(hrLeaveManagedRequest)
    .set({ durationMinutes: 60 })
    .where(eq(hrLeaveManagedRequest.requestId, l.id));
  if (rosterIntegration) {
    await assert.rejects(
      () =>
        db()
          .update(hrLeaveSegment)
          .set({ startMinute: 570 })
          .where(eq(hrLeaveSegment.requestId, l.id)),
      (error: any) => /qa invalid segment/.test(String(error.cause))
    );
    return;
  }
  await db()
    .update(hrLeaveSegment)
    .set({ startMinute: 570 })
    .where(eq(hrLeaveSegment.requestId, l.id));
  await assert.rejects(
    () => atomic(() => snapshotSourceGuards(f.admin, plan)),
    /Schedule changed/
  );
  await assert.rejects(() => preview(f), /inconsistent segments/);
});
for (const attribution of ['natural_date', 'business_date'] as const)
  test(
    `isolated cross-year roster real request approval and refund by ${attribution}`,
    {
      skip: !(
        rosterIntegration && process.env.HR_ROSTER_YEAR_CANDIDATE === '1'
      ),
    },
    async () => {
      const night: ScheduleShiftDefinition = {
        ...def,
        code: 'YEAR-NIGHT',
        days: def.days.map((d) => ({
          ...d,
          startMinute: 1320,
          endMinute: 1800,
          breaks: [],
        })),
      };
      const f = await fixture(night);
      const { getAuth } = await import('../src/core/auth');
      const cookieName = (await (await getAuth()).$context).authCookies
        .sessionToken.name;
      const makeCookie = async (userId: string) => {
        const token = randomUUID();
        await db()
          .insert(session)
          .values({
            id: token,
            token,
            userId,
            expiresAt: new Date(Date.now() + 3600000),
          });
        const signature = createHmac('sha256', process.env.AUTH_SECRET!)
          .update(token)
          .digest('base64');
        return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
      };
      const workerCookie = await makeCookie(f.worker.userId);
      const adminCookie = await makeCookie(f.admin.userId);
      const { POST: leaveHttp } =
        await import('../src/routes/api/hr/mobile/leave');
      const { GET: previewHttp } =
        await import('../src/routes/api/hr/leave-management');
      const { POST: entitlementHttp } =
        await import('../src/routes/api/hr/leave-entitlements');
      const post = async (
        handler: typeof leaveHttp,
        path: string,
        cookie: string,
        action: string,
        data: unknown
      ) => {
        const response = await handler({
          request: new Request(`http://localhost:3000/api/hr/${path}`, {
            method: 'POST',
            headers: {
              cookie,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
              'X-WorkPass-Leave-Format': 'roster-v2',
            },
            body: JSON.stringify({ companyId: f.company.id, action, data }),
          }),
        });
        assert.equal(response.status, 200, await response.clone().text());
        return (await response.json()).data;
      };
      await assign(f, '2035-12-01', '2035-12-31');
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
      const definition = {
        code: 'YEAR-NIGHT',
        name: 'Synthetic',
        leaveType: 'annual',
        dailyMinutes: 480,
        dayStartTime: '09:00',
        workWeek: [1, 2, 3, 4, 5],
        entitlementMode: 'manual',
        annualGrantMinutes: 0,
        monthlyAccrualMinutes: 0,
        allowNegative: false,
        allowedUnits: ['day'],
        calculation: {
          mode: 'roster',
          publicHolidays: 'include',
          breaks: 'exclude',
          restDays: 'exclude',
          halfDay: 'disabled',
          yearAttribution: attribution,
        },
      };
      const policy = await leaveManagementCommand(f.admin, 'policy.save', {
        definition,
        idempotencyKey: randomUUID(),
      });
      await leaveManagementCommand(f.admin, 'policy.publish', {
        id: policy.id,
        version: 1,
        idempotencyKey: randomUUID(),
      });
      for (const year of [2035, 2036])
        await leaveManagementCommand(
          f.admin,
          'entitlement.adjust',
          {
            personId: f.p.id,
            policyId: policy.id,
            year,
            version: 0,
            minutes:
              attribution === 'natural_date' && year === 2036 ? 300 : 600,
            reason: 'Synthetic grant',
            idempotencyKey: randomUUID(),
          },
          true
        );
      const input = {
        leaveType: 'annual',
        policyId: policy.id,
        unit: 'day',
        startOn: '2035-12-31',
        endOn: '2035-12-31',
      };
      if (attribution === 'natural_date') {
        const insufficient = await prepareLeavePreview(f.worker, input, {
          rosterComparison: true,
          integrationSubmit: true,
        });
        assert.equal(insufficient.result.canSubmit, false);
        assert.deepEqual(insufficient.result.yearBreakdown, [
          { year: 2035, chargeMinutes: 120, availableMinutes: 600 },
          { year: 2036, chargeMinutes: 360, availableMinutes: 300 },
        ]);
        await assert.rejects(() =>
          managedSubmit(
            f.worker,
            {
              ...input,
              reason: 'Synthetic insufficient balance',
              previewFingerprint: insufficient.result.previewFingerprint,
              idempotencyKey: randomUUID(),
            },
            true
          )
        );
        const firstBalance = (
          await leaveBalances(f.worker, { year: 2035 }, true)
        ).items.find((x: any) => x.policyId === policy.id);
        assert.equal(firstBalance?.reservedMinutes, 0);
        const item = (
          await leaveBalances(f.worker, { year: 2036 }, true)
        ).items.find((x: any) => x.policyId === policy.id);
        assert.ok(item);
        assert.equal(item.reservedMinutes, 0);
        await leaveManagementCommand(
          f.admin,
          'entitlement.adjust',
          {
            personId: f.p.id,
            policyId: policy.id,
            year: 2036,
            version: item.version,
            minutes: 300,
            reason: 'Synthetic top up',
            idempotencyKey: randomUUID(),
          },
          true
        );
      }
      const p = await prepareLeavePreview(f.worker, input, {
        rosterComparison: true,
        integrationSubmit: true,
      });
      assert.equal(p.result.canSubmit, true, JSON.stringify(p.result.blockers));
      const previewUrl = `http://localhost:3000/api/hr/leave-management?${new URLSearchParams({ companyId: f.company.id, view: 'preview', ...input })}`;
      const oldPreview = await previewHttp({
        request: new Request(previewUrl, {
          headers: {
            cookie: workerCookie,
            'X-WorkPass-Leave-Format': 'roster-v2',
          },
        }),
      });
      assert.equal(oldPreview.status, 409);
      const previewResponse = await previewHttp({
        request: new Request(previewUrl, {
          headers: {
            cookie: workerCookie,
            'X-WorkPass-Leave-Format': 'roster-v2',
            'X-WorkPass-Leave-Year-Breakdown': 'v1',
          },
        }),
      });
      assert.equal(
        previewResponse.status,
        200,
        await previewResponse.clone().text()
      );
      const routePreview = (await previewResponse.json()).data;
      assert.equal(routePreview.canSubmit, true);
      assert.equal(
        routePreview.previewFingerprint,
        p.result.previewFingerprint
      );
      assert.deepEqual(
        routePreview.yearBreakdown,
        attribution === 'natural_date'
          ? [
              { year: 2035, chargeMinutes: 120, availableMinutes: 600 },
              { year: 2036, chargeMinutes: 360, availableMinutes: 600 },
            ]
          : [{ year: 2035, chargeMinutes: 480, availableMinutes: 600 }]
      );
      const oldSubmit = await leaveHttp({
        request: new Request('http://localhost:3000/api/hr/mobile/leave', {
          method: 'POST',
          headers: {
            cookie: workerCookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
            'X-WorkPass-Leave-Format': 'roster-v2',
          },
          body: JSON.stringify({
            companyId: f.company.id,
            action: 'submit',
            data: {
              ...input,
              reason: 'Synthetic old client',
              previewFingerprint: routePreview.previewFingerprint,
              idempotencyKey: randomUUID(),
            },
          }),
        }),
      });
      assert.equal(oldSubmit.status, 409);
      assert.equal(
        (await leaveBalances(f.worker, { year: 2035 }, true)).items.find(
          (x: any) => x.policyId === policy.id
        )?.reservedMinutes,
        0
      );
      assert.equal(
        (await leaveBalances(f.worker, { year: 2036 }, true)).items.find(
          (x: any) => x.policyId === policy.id
        )?.reservedMinutes,
        0
      );
      const submitData = {
        ...input,
        reason: 'Synthetic',
        previewFingerprint: routePreview.previewFingerprint,
        yearBreakdownFormat: 'v1',
        idempotencyKey: randomUUID(),
      };
      let r = await post(
        leaveHttp,
        'mobile/leave',
        workerCookie,
        'submit',
        submitData
      );
      assert.ok(r);
      assert.equal(
        (
          await post(
            leaveHttp,
            'mobile/leave',
            workerCookie,
            'submit',
            submitData
          )
        ).id,
        r.id
      );
      const balance = async (year: number) => {
        const item = (await leaveBalances(f.worker, { year }, true)).items.find(
          (x: any) => x.policyId === policy.id
        );
        assert.ok(item);
        return item;
      };
      const firstYearMinutes = attribution === 'natural_date' ? 120 : 480;
      const secondYearMinutes = attribution === 'natural_date' ? 360 : 0;
      assert.equal((await balance(2035)).reservedMinutes, firstYearMinutes);
      assert.equal((await balance(2036)).reservedMinutes, secondYearMinutes);
      await post(leaveHttp, 'mobile/leave', workerCookie, 'cancel', {
        id: r.id,
        version: 1,
      });
      assert.equal((await balance(2035)).reservedMinutes, 0);
      assert.equal((await balance(2036)).reservedMinutes, 0);
      const again = await prepareLeavePreview(f.worker, input, {
        rosterComparison: true,
        integrationSubmit: true,
      });
      r = await post(leaveHttp, 'mobile/leave', workerCookie, 'submit', {
        ...input,
        reason: 'Synthetic second request',
        previewFingerprint: again.result.previewFingerprint,
        yearBreakdownFormat: 'v1',
        idempotencyKey: randomUUID(),
      });
      assert.ok(r);
      const { hrPayroll } =
        await import('../src/config/db/hr-operations-schema');
      const payrollId = randomUUID();
      await db().insert(hrPayroll).values({
        id: payrollId,
        companyId: f.company.id,
        personId: f.p.id,
        period: '2036-01',
        grossCents: 0,
        status: 'approved',
        createdBy: f.admin.userId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await assert.rejects(
        () =>
          leaveCommand(
            f.admin,
            'review',
            { id: r.id, version: 1, decision: 'approved', reason: 'Synthetic' },
            true
          ),
        /payroll/i
      );
      assert.equal((await balance(2035)).reservedMinutes, firstYearMinutes);
      assert.equal((await balance(2036)).reservedMinutes, secondYearMinutes);
      await db()
        .update(hrPayroll)
        .set({ status: 'void' })
        .where(eq(hrPayroll.id, payrollId));
      await post(leaveHttp, 'mobile/leave', adminCookie, 'review', {
        id: r.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic',
      });
      assert.equal((await balance(2035)).usedMinutes, firstYearMinutes);
      assert.equal((await balance(2036)).usedMinutes, secondYearMinutes);
      const { leaveEntitlementCommand } =
        await import('../src/modules/hr/leave-entitlements');
      const revoke = (await post(
        entitlementHttp,
        'leave-entitlements',
        workerCookie,
        'revocation.request',
        {
          requestId: r.id,
          version: 2,
          reason: 'Synthetic',
          idempotencyKey: randomUUID(),
        }
      )) as { id: string };
      await db()
        .update(hrPayroll)
        .set({ status: 'approved' })
        .where(eq(hrPayroll.id, payrollId));
      await assert.rejects(
        () =>
          leaveEntitlementCommand(
            f.admin,
            'revocation.review',
            {
              id: revoke.id,
              version: 1,
              decision: 'approved',
              reason: 'Synthetic',
              idempotencyKey: randomUUID(),
            },
            true
          ),
        /payroll/i
      );
      assert.equal((await balance(2035)).usedMinutes, firstYearMinutes);
      assert.equal((await balance(2036)).usedMinutes, secondYearMinutes);
      await db()
        .update(hrPayroll)
        .set({ status: 'void' })
        .where(eq(hrPayroll.id, payrollId));
      await post(
        entitlementHttp,
        'leave-entitlements',
        adminCookie,
        'revocation.review',
        {
          id: revoke.id,
          version: 1,
          decision: 'approved',
          reason: 'Synthetic',
          idempotencyKey: randomUUID(),
        }
      );
      assert.equal((await balance(2035)).usedMinutes, 0);
      assert.equal((await balance(2036)).usedMinutes, 0);
    }
  );
