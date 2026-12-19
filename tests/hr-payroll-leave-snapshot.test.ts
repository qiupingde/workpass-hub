import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

import type {
  EntitlementGrantPreview,
  EntitlementMutationResult,
} from '../src/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '../src/config/hr/leave-management';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-payroll-leave-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-leave-tests',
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
const d1 = process.env.HR_PAYROLL_LEAVE_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db'),
  { atomic } = await import('../src/core/db/atomic'),
  { hrCompany } = await import('../src/config/db/hr-core-schema'),
  { hrLeaveBalance, hrLeavePolicy, hrLeaveCalendar } =
    await import('../src/config/db/hr-leave-management-schema'),
  {
    hrLeaveEntitlementAccount: accounts,
    hrLeaveEntitlementLot: lots,
    hrLeaveEntitlementEvent: events,
  } = await import('../src/config/db/hr-leave-entitlement-schema'),
  { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema'),
  { leaveManagementCommand: manage } =
    await import('../src/modules/hr/leave-management'),
  { leaveEntitlementCommand: command } =
    await import('../src/modules/hr/leave-entitlements'),
  { preparePayrollLeaveSnapshot: prepare } =
    await import('../src/modules/hr/payroll-settlement/approval-leave');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
const asOf = Date.parse('2030-03-01T00:00:00Z');
function definition(code = 'TEST'): LeavePolicyDefinition {
  return {
    code,
    name: `Synthetic ${code}`,
    leaveType: 'other',
    dailyMinutes: 480,
    dayStartTime: '09:00',
    workWeek: [1, 2, 3, 4, 5, 6, 7],
    entitlementMode: 'manual',
    annualGrantMinutes: 0,
    monthlyAccrualMinutes: 0,
    allowNegative: false,
    allowedUnits: ['day', 'half_day', 'hours'],
  };
}
function funded(
  code: string,
  unit: 'minute' | 'day' = 'minute'
): LeavePolicyDefinition {
  return {
    ...definition(code),
    allowedUnits:
      unit === 'day' ? ['day', 'half_day'] : ['day', 'half_day', 'hours'],
    funding: {
      kind: 'entitlement_lots',
      unit,
      grantTicks: 0,
      grantStartOn: '2030-01-01',
      automaticExpiry: { kind: 'none' },
      carry: {
        enabled: false,
        ratioBasisPoints: 0,
        capTicks: null,
        validMonths: 6,
        maxGenerations: 1,
      },
      manualSourceKind: 'manual_confirmation',
      electionGroup: code,
      applicabilityNote: 'Explicit synthetic company choice.',
    },
  };
}
async function policy(f: Fixture, definition: LeavePolicyDefinition) {
  const saved = await manage(f.admin, 'policy.save', {
    definition,
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return (
    await db()
      .select()
      .from(hrLeavePolicy)
      .where(eq(hrLeavePolicy.id, saved.id))
  )[0]!;
}
async function grant(
  f: Fixture,
  policyId: string,
  ticks: number,
  validFrom = '2029-01-01',
  expiresOn: string | null = null
) {
  const input = {
    personId: f.person.id,
    policyId,
    ticks,
    validFrom,
    expiresOn,
    source: { kind: 'manual_confirmation', reference: randomUUID() },
    applicabilityBasis: 'Synthetic eligibility basis',
    reason: 'Private management description must stay private',
  };
  const p = (await command(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  assert.equal(p.canConfirm, true, JSON.stringify(p.blockers));
  return command(f.admin, 'grant.confirm', {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  }) as Promise<EntitlementMutationResult>;
}
async function legacy(
  f: Fixture,
  key: string,
  patch: Record<string, unknown> = {}
) {
  const row = {
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    policyKey: key,
    year: 2030,
    updatedAt: Date.now(),
    ...patch,
  };
  await db().insert(hrLeaveBalance).values(row);
  return row;
}
async function employment(f: Fixture) {
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: '2030-01-01',
    endOn: null,
    status: 'active',
  });
}
async function assertGuardRollback(
  f: Fixture,
  prepared: Awaited<ReturnType<typeof prepare>>
) {
  const requestKey = randomUUID();
  await assert.rejects(
    atomic((q) => [
      q.insert(hrOperationReceipt).values({
        id: randomUUID(),
        companyId: f.company.id,
        actorId: f.admin.userId,
        requestKey,
        action: 'synthetic.payroll.leave',
        fingerprint: '{}',
        resultJson: '{}',
        createdAt: Date.now(),
      }),
      ...prepared.guards(q),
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
}

test('PL01 approval projection is finance-only, read-only and keeps unposted annual entitlement separate', async () => {
  const f = await quantityFixture();
  await policy(f, {
    ...definition(),
    entitlementMode: 'annual',
    annualGrantMinutes: 480,
  });
  const p = await prepare(f.contexts.finance!, f.person.id, asOf),
    row = p.snapshot.balances[0]!;
  assert.equal(p.snapshot.basis, 'posted_ledger_at_approval');
  assert.equal(p.snapshot.effectiveDate, '2030-03-01');
  assert.equal(row.availableTicks, 0);
  assert.equal(row.accrualDueTicks, 480);
  assert.equal(row.fundingKind, 'legacy_aggregate');
  if (row.fundingKind === 'legacy_aggregate') {
    assert.equal(row.balanceId, null);
    assert.equal(row.availableIncludingAccrualDueTicks, 480);
  }
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.companyId, f.company.id))
    ).length,
    0
  );
  await atomic((q) => p.guards(q));
  for (const role of ['hr', 'foreman', 'worker'])
    await assert.rejects(prepare(f.contexts[role]!, f.person.id, asOf));
  const other = await quantityFixture();
  await assert.rejects(prepare(f.admin, other.person.id, asOf), /not found/);
});

test('PL02 legacy posted arithmetic excludes unposted monthly accrual and uses confirmed full employment coverage', async () => {
  const f = await quantityFixture(),
    p = await policy(f, {
      ...definition(),
      entitlementMode: 'monthly',
      monthlyAccrualMinutes: 30,
    });
  await employment(f);
  await legacy(f, p.key, {
    grantedMinutes: 480,
    accruedMinutes: 120,
    adjustedMinutes: -30,
    reservedMinutes: 20,
    usedMinutes: 50,
    accruedThrough: 1,
  });
  const result = await prepare(f.admin, f.person.id, asOf),
    row = result.snapshot.balances[0]!;
  assert.equal(row.availableTicks, 500);
  assert.equal(row.accrualDueTicks, 30);
  assert.equal(row.accrualDueIssueCode, null);
  assert.equal(row.fundingKind, 'legacy_aggregate');
  if (row.fundingKind === 'legacy_aggregate')
    assert.equal(row.availableIncludingAccrualDueTicks, 530);
  await atomic((q) => result.guards(q));
});

test('PL03 lot balances preserve all posted counters, future, expired eligibility and day/minute units independently', async () => {
  const f = await quantityFixture(),
    p = await policy(f, funded('MINUTE')),
    days = await policy(f, funded('DAY', 'day'));
  const a = await grant(f, p.id, 1000);
  await grant(f, p.id, 200, '2030-04-01');
  await grant(f, p.id, 300, '2029-01-01', '2030-02-28');
  const reversed = await grant(f, p.id, 100),
    d = await grant(f, days.id, 4);
  // Synthetic ledger state exercises all independent posted counters; grants above use the actual service.
  await db()
    .update(lots)
    .set({
      reservedTicks: 100,
      usedTicks: 200,
      expiredTicks: 50,
      revokedTicks: 30,
      transferredOutTicks: 20,
      version: 2,
    })
    .where(eq(lots.id, a.id));
  await db()
    .update(lots)
    .set({ status: 'reversed', revokedTicks: 100, version: 2 })
    .where(eq(lots.id, reversed.id));
  await db()
    .update(lots)
    .set({ reservedTicks: 1, usedTicks: 1, version: 2 })
    .where(eq(lots.id, d.id));
  const result = await prepare(f.admin, f.person.id, asOf),
    min = result.snapshot.balances.find((r) => r.policyKey === p.key)!,
    day = result.snapshot.balances.find((r) => r.policyKey === days.key)!;
  assert.equal(min.fundingKind, 'entitlement_lots');
  assert.equal(day.fundingKind, 'entitlement_lots');
  if (
    min.fundingKind !== 'entitlement_lots' ||
    day.fundingKind !== 'entitlement_lots'
  )
    return;
  assert.deepEqual(
    [
      min.grantedTicks,
      min.reservedTicks,
      min.usedTicks,
      min.expiredTicks,
      min.revokedTicks,
      min.transferredOutTicks,
      min.availableTicks,
      min.futureTicks,
      min.dueExpiryTicks,
    ],
    [1600, 100, 200, 50, 130, 20, 600, 200, 300]
  );
  assert.deepEqual(
    [day.unit, day.ticksPerUnit, day.availableTicks],
    ['day', 2, 2]
  );
  assert.equal(
    JSON.stringify(result.snapshot).includes('Private management'),
    false
  );
  await atomic((q) => result.guards(q));
});

test('PL04 unresolvable automatic accrual is explicitly unknown while posted balances remain precise', async () => {
  const f = await quantityFixture(),
    legacyPolicy = await policy(f, {
      ...definition('OLD'),
      entitlementMode: 'monthly',
      monthlyAccrualMinutes: 30,
    }),
    def = funded('LOT');
  def.entitlementMode = 'monthly';
  def.funding!.grantTicks = 60;
  const p = await policy(f, def);
  await legacy(f, legacyPolicy.key, { grantedMinutes: 100 });
  await grant(f, p.id, 200);
  const result = await prepare(f.admin, f.person.id, asOf);
  for (const row of result.snapshot.balances) {
    assert.equal(row.accrualDueTicks, null);
    assert.equal(
      row.accrualDueIssueCode,
      'payroll_leave_employment_unresolved'
    );
  }
  assert.deepEqual(
    result.snapshot.balances.map((r) => r.availableTicks).sort((a, b) => a - b),
    [100, 200]
  );
  await atomic((q) => result.guards(q));
});

test('PL05 automatic lot accrual counts completed unposted periods only and never grants them in the snapshot', async () => {
  const f = await quantityFixture(),
    def = funded('AUTO', 'day');
  def.entitlementMode = 'monthly';
  def.funding!.grantTicks = 2;
  const p = await policy(f, def);
  await employment(f);
  await grant(f, p.id, 4, '2030-01-01');
  const result = await prepare(f.admin, f.person.id, asOf),
    row = result.snapshot.balances[0]!;
  assert.equal(row.availableTicks, 4);
  assert.equal(row.accrualDueTicks, 4);
  assert.equal(
    (
      await db()
        .select()
        .from(events)
        .where(
          sql`${events.companyId}=${f.company.id} and ${events.kind}='automatic_period'`
        )
    ).length,
    0
  );
  await atomic((q) => result.guards(q));
});

test('PL06 closed legacy balance stays explanatory and is not counted again with its receiving account', async () => {
  const f = await quantityFixture(),
    old = await policy(f, definition('LEGACY')),
    modern = await policy(f, funded('NEW')),
    balance = await legacy(f, old.key, { grantedMinutes: 1000 });
  await grant(f, modern.id, 1000);
  const a = (
    await db()
      .select()
      .from(accounts)
      .where(eq(accounts.companyId, f.company.id))
  )[0]!;
  await db()
    .update(accounts)
    .set({
      legacyPolicyKey: old.key,
      closureJson: '{}',
      version: sql`${accounts.version}+1`,
    })
    .where(eq(accounts.id, a.id));
  await db()
    .update(hrLeaveBalance)
    .set({
      closedAt: asOf,
      closedToAccountId: a.id,
      closureSnapshotJson: '{}',
      version: 2,
    })
    .where(eq(hrLeaveBalance.id, balance.id));
  const result = await prepare(f.admin, f.person.id, asOf),
    historical = result.snapshot.balances.find((r) => r.policyKey === old.key)!;
  assert.equal(historical.includedInAvailable, false);
  assert.equal(historical.availableTicks, 1000);
  assert.equal(historical.accrualDueTicks, 0);
  assert.equal(
    result.snapshot.balances
      .filter((r) => r.includedInAvailable)
      .reduce((n, r) => n + r.availableTicks, 0),
    1000
  );
  await atomic((q) => result.guards(q));
});

test('PL07 new-account and new-current-policy phantoms invalidate a previously empty snapshot', async () => {
  const f = await quantityFixture(),
    beforePolicy = await prepare(f.admin, f.person.id, asOf),
    p = await policy(f, funded('NEW'));
  await assertGuardRollback(f, beforePolicy);
  const beforeAccount = await prepare(f.admin, f.person.id, asOf);
  await grant(f, p.id, 100);
  await assertGuardRollback(f, beforeAccount);
});

test('PL08 same-count counter change invalidates snapshot even without a version bump and preserves the captured object', async () => {
  const f = await quantityFixture(),
    p = await policy(f, funded('STATE')),
    lot = await grant(f, p.id, 100),
    prepared = await prepare(f.admin, f.person.id, asOf),
    frozen = JSON.stringify(prepared.snapshot);
  await db().update(lots).set({ usedTicks: 10 }).where(eq(lots.id, lot.id));
  await assertGuardRollback(f, prepared);
  assert.equal(JSON.stringify(prepared.snapshot), frozen);
  assert.equal(
    (await prepare(f.admin, f.person.id, asOf)).snapshot.balances[0]!
      .availableTicks,
    90
  );
});

test('PL09 posted automatic event and employment phantom are protected independently of account versions', async () => {
  const f = await quantityFixture(),
    def = funded('AUTO');
  def.entitlementMode = 'monthly';
  def.funding!.grantTicks = 60;
  const p = await policy(f, def);
  await grant(f, p.id, 100);
  const beforeEmployment = await prepare(f.admin, f.person.id, asOf);
  await employment(f);
  await assertGuardRollback(f, beforeEmployment);
  const beforeEvent = await prepare(f.admin, f.person.id, asOf),
    a = (
      await db()
        .select()
        .from(accounts)
        .where(eq(accounts.companyId, f.company.id))
    )[0]!;
  await db()
    .insert(events)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      accountId: a.id,
      eventKey: randomUUID(),
      kind: 'automatic_period',
      description: 'Synthetic posted key',
      reason: 'Synthetic period guard evidence',
      snapshotJson: JSON.stringify({ periodKey: '2030-01' }),
      actorId: f.admin.userId,
      createdAt: asOf,
    });
  await assertGuardRollback(f, beforeEvent);
  assert.equal(
    (await prepare(f.admin, f.person.id, asOf)).snapshot.balances[0]!
      .accrualDueTicks,
    60
  );
});

test('PL10 effective date uses the captured leave calendar timezone and its absent-row guard', async () => {
  const f = await quantityFixture(),
    at = Date.parse('2030-02-28T23:00:00Z'),
    before = await prepare(f.admin, f.person.id, at);
  assert.equal(before.snapshot.effectiveDate, '2030-03-01');
  await manage(f.admin, 'calendar.save', {
    version: 0,
    definition: { timezone: 'Asia/Singapore', holidays: [], workingDates: [] },
    idempotencyKey: randomUUID(),
  });
  await assertGuardRollback(f, before);
  const beforeTimezoneChange = await prepare(f.admin, f.person.id, at);
  await db()
    .update(hrCompany)
    .set({ timezone: 'UTC' })
    .where(eq(hrCompany.id, f.company.id));
  await manage(f.admin, 'calendar.save', {
    version: 1,
    definition: { timezone: 'UTC', holidays: [], workingDates: [] },
    idempotencyKey: randomUUID(),
  });
  await assertGuardRollback(f, beforeTimezoneChange);
  const result = await prepare(f.admin, f.person.id, at);
  assert.equal(result.snapshot.effectiveDate, '2030-02-28');
  await atomic((q) => result.guards(q));
});
