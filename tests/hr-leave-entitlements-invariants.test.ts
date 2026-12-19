import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  EntitlementGrantPreview,
  EntitlementMaintenancePreview,
  EntitlementMutationResult,
  LeaveRevocation,
  LegacyEntitlementTransferPreview,
} from '../src/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '../src/config/hr/leave-management';

// No business-module static imports: envConfigs must be evaluated only after
// the isolated schema/driver fixture has set its environment.
const { fixture, db } = await import('./helpers/hr-roster-fixture');
const { envConfigs } = await import('../src/config');
assert.equal(
  envConfigs.database_url,
  process.env.DATABASE_URL,
  'Refuse writes when business configuration escaped the isolated fixture'
);
assert.ok(
  resolve(envConfigs.database_url.slice(5)).startsWith(
    resolve(tmpdir()) + '\\'
  ) ||
    resolve(envConfigs.database_url.slice(5)).startsWith(
      resolve(tmpdir()) + '/'
    )
);
const {
  leaveManagementCommand: manage,
  preview,
  balances,
} = await import('../src/modules/hr/leave-management');
const { leaveCommand } = await import('../src/modules/hr/leave');
const { leaveEntitlementCommand: command, getLeaveEntitlements: get } =
  await import('../src/modules/hr/leave-entitlements');
const { hrLeavePolicy: policies, hrLeaveBalance: legacyBalances } =
  await import('../src/config/db/hr-leave-management-schema');
const { hrLeaveEntitlementLot: lots, hrLeaveEntitlementEvent: events } =
  await import('../src/config/db/hr-leave-entitlement-schema');
const { hrPerson } = await import('../src/config/db/hr-core-schema');
const definition: LeavePolicyDefinition = {
  code: 'ROOT',
  name: 'Synthetic independent funded policy',
  leaveType: 'other',
  dailyMinutes: 540,
  dayStartTime: '09:00',
  workWeek: [1, 2, 3, 4, 5, 6, 7],
  entitlementMode: 'manual',
  annualGrantMinutes: 0,
  monthlyAccrualMinutes: 0,
  allowNegative: false,
  allowedUnits: ['day', 'half_day'],
  funding: {
    kind: 'entitlement_lots',
    unit: 'day',
    grantTicks: 0,
    grantStartOn: '2026-01-01',
    automaticExpiry: { kind: 'none' },
    carry: {
      enabled: true,
      ratioBasisPoints: 5000,
      capTicks: 2,
      validMonths: 6,
      maxGenerations: 1,
    },
    manualSourceKind: 'manual_confirmation',
    electionGroup: 'root-invariant',
    applicabilityNote: 'Synthetic explicit policy, not a statutory default',
  },
};
async function setup(patch: Partial<LeavePolicyDefinition> = {}) {
  const f = await fixture(1),
    def = { ...definition, ...patch };
  const p = await manage(f.admin, 'policy.save', {
    definition: def,
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: p.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const flow = await manage(f.admin, 'workflow.save', {
    definition: {
      name: 'Independent HR approval',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [{ name: 'HR', mode: 'any', approvers: { kind: 'hr' } }],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'workflow.publish', {
    id: flow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return { ...f, policyId: p.id, definition: def };
}
type F = Awaited<ReturnType<typeof setup>>;
async function grant(
  f: F,
  ticks = 4,
  validFrom = '2035-01-01',
  expiresOn: string | null = null
) {
  const input = {
    personId: f.people[0].id,
    policyId: f.policyId,
    ticks,
    validFrom,
    expiresOn,
    source: { kind: 'manual_confirmation' as const, reference: randomUUID() },
    applicabilityBasis: 'Independent synthetic confirmation',
    reason: 'Synthetic test grant',
  };
  const p = (await command(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  assert.equal(p.canConfirm, true, JSON.stringify(p.blockers));
  const body = {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  };
  const result = (await command(
    f.admin,
    'grant.confirm',
    body
  )) as EntitlementMutationResult;
  return {
    body,
    result,
    accountId: ((await get(f.employee, { view: 'accounts' })) as any).items[0]
      .id as string,
  };
}
async function application(f: F, on = '2035-06-15') {
  const input = {
      policyId: f.policyId,
      leaveType: 'other' as const,
      startOn: on,
      endOn: on,
      unit: 'day' as const,
    },
    p = await preview(f.employee, input);
  assert.equal(p.canSubmit, true, JSON.stringify(p.blockers));
  return {
    ...input,
    fundingFingerprint: p.funding!.fingerprint,
    idempotencyKey: randomUUID(),
    reason: 'Independent synthetic application',
  };
}
async function assertLedger(f: F) {
  const recorded = await db()
    .select()
    .from(lots)
    .where(eq(lots.companyId, f.company.id));
  const journal = await db()
    .select()
    .from(events)
    .where(eq(events.companyId, f.company.id));
  const buckets = [
    'granted',
    'reserved',
    'used',
    'expired',
    'revoked',
    'transferredOut',
  ] as const;
  for (const lot of recorded) {
    for (const bucket of buckets)
      assert.equal(
        journal
          .filter((e: any) => e.lotId === lot.id)
          .reduce((sum: number, e: any) => sum + e[`${bucket}Delta`], 0),
        lot[`${bucket}Ticks`],
        `${bucket} reconstructed from immutable events`
      );
    assert.ok(
      lot.grantedTicks -
        lot.reservedTicks -
        lot.usedTicks -
        lot.expiredTicks -
        lot.revokedTicks -
        lot.transferredOutTicks >=
        0
    );
  }
  return { lots: recorded.length, events: journal.length };
}

test('EDI01 separate preview fingerprints competing for the same remaining funding commit one reservation with replayable ledger', async () => {
  const f = await setup();
  await grant(f, 2);
  const first = await application(f, '2035-06-15'),
    second = await application(f, '2035-06-16');
  const results = await Promise.allSettled([
    leaveCommand(f.employee, 'submit', first),
    leaveCommand(f.employee, 'submit', second),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const account = ((await get(f.employee, { view: 'accounts' })) as any)
    .items[0];
  assert.equal(account.reservedTicks, 2);
  await assertLedger(f);
  const index = results.findIndex((r) => r.status === 'fulfilled'),
    success = results[index] as PromiseFulfilledResult<{ id: string }>;
  await leaveCommand(f.employee, 'cancel', {
    id: success.value.id,
    version: 1,
  });
  const after = await assertLedger(f);
  assert.equal(after.lots, 1);
  assert.equal(
    ((await get(f.employee, { view: 'accounts' })) as any).items[0]
      .reservedTicks,
    0
  );
});
test('EDI02 unknown-response replay preserves original result after full use while altered payload cannot write another event', async () => {
  const f = await setup(),
    g = await grant(f, 2),
    body = await application(f),
    r = await leaveCommand(f.employee, 'submit', body);
  await leaveCommand(f.admin, 'review', {
    id: r.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent approved',
  });
  const before = await assertLedger(f);
  assert.deepEqual(await leaveCommand(f.employee, 'submit', body), {
    id: r.id,
  });
  assert.deepEqual(await command(f.admin, 'grant.confirm', g.body), g.result);
  await assert.rejects(
    command(f.admin, 'grant.confirm', { ...g.body, ticks: 3 }),
    /different|Idempotency/i
  );
  assert.deepEqual(await assertLedger(f), before);
});
test('EDI03 passed expiry refunds to original lot expired bucket and inactive employee retains approved-leave history', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-06-01T04:00:00Z'),
  });
  try {
    const f = await setup();
    await grant(f, 2, '2026-01-01', '2026-06-30');
    const r = await leaveCommand(
      f.employee,
      'submit',
      await application(f, '2026-06-15')
    );
    await leaveCommand(f.admin, 'review', {
      id: r.id,
      version: 1,
      decision: 'approved',
      reason: 'Original June approval',
    });
    t.mock.timers.setTime(Date.parse('2026-07-01T04:00:00Z'));
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.people[0].id));
    const rev = (await command(f.employee, 'revocation.request', {
      requestId: r.id,
      version: 2,
      reason: 'Independent return',
      idempotencyKey: randomUUID(),
    })) as EntitlementMutationResult;
    await command(f.admin, 'revocation.review', {
      id: rev.id,
      version: 1,
      decision: 'approved',
      reason: 'Independent return approved',
      idempotencyKey: randomUUID(),
    });
    const detail = (await get(f.employee, {
      view: 'revocation',
      id: rev.id,
    })) as LeaveRevocation;
    assert.equal(detail.expiredRefundTicks, 2);
    assert.equal(detail.refund!.ticks, 2);
    assert.equal(detail.refundDestination, 'original_lots');
    const [row] = await db()
      .select()
      .from(lots)
      .where(eq(lots.companyId, f.company.id));
    assert.equal(row.expiredTicks, 2);
    assert.equal(row.usedTicks, 0);
    await assertLedger(f);
  } finally {
    t.mock.timers.reset();
  }
});
test('EDI04 existing annual cycle retains its original cap when another policy revision grants more', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-10-01T04:00:00Z'),
  });
  try {
    const f = await setup();
    await grant(f, 3, '2026-01-01', '2026-12-31');
    const [p] = await db()
      .select()
      .from(policies)
      .where(eq(policies.id, f.policyId));
    const saved = await manage(f.admin, 'policy.save', {
      id: p.id,
      version: p.version,
      definition: {
        ...f.definition,
        funding: {
          ...f.definition.funding!,
          carry: { ...f.definition.funding!.carry, capTicks: 50 },
        },
      },
      idempotencyKey: randomUUID(),
    });
    await manage(f.admin, 'policy.publish', {
      id: saved.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    f.policyId = saved.id;
    const g = await grant(f, 3, '2026-01-01', '2026-12-31');
    t.mock.timers.setTime(Date.parse('2027-01-01T04:00:00Z'));
    const plan = (await command(f.admin, 'maintenance.preview', {
      accountId: g.accountId,
      settleYear: 2026,
    })) as EntitlementMaintenancePreview;
    assert.equal(plan.cycle!.carryRule.capTicks, 2);
    assert.equal(plan.carryTicks, 2);
    assert.equal(plan.expiryTicks, 4);
    await command(f.admin, 'maintenance.apply', {
      accountId: g.accountId,
      settleYear: 2026,
      fingerprint: plan.fingerprint,
      reason: 'Independent settlement',
      idempotencyKey: randomUUID(),
    });
    await assertLedger(f);
  } finally {
    t.mock.timers.reset();
  }
});
test('EDI05 permanent legacy closure removes phantom next-year accrual in read projections and retains old used values', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-10-01T04:00:00Z'),
  });
  try {
    const f = await setup({
      funding: { ...definition.funding!, unit: 'minute' },
    });
    const old = await manage(f.admin, 'policy.save', {
      definition: {
        ...definition,
        code: 'OLDROOT',
        funding: undefined,
        entitlementMode: 'annual',
        annualGrantMinutes: 1080,
      },
      idempotencyKey: randomUUID(),
    });
    await manage(f.admin, 'policy.publish', {
      id: old.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const [oldRow] = await db()
      .select()
      .from(policies)
      .where(eq(policies.id, old.id));
    const input = {
      personId: f.people[0].id,
      legacyPolicyKey: oldRow.key,
      targetPolicyId: f.policyId,
      validFrom: '2026-10-01',
      expiresOn: null,
      automaticGrantStartOn: '2027-01-01',
      reason: 'Independent legacy closure',
    };
    const p = (await command(
      f.admin,
      'legacyTransfer.preview',
      input
    )) as LegacyEntitlementTransferPreview;
    assert.equal(p.totalMinutes, 1080);
    const result = (await command(f.admin, 'legacyTransfer.confirm', {
      ...input,
      fingerprint: p.fingerprint,
      idempotencyKey: randomUUID(),
    })) as EntitlementMutationResult;
    t.mock.timers.setTime(Date.parse('2027-01-01T04:00:00Z'));
    const next = await balances(f.employee, { year: 2027 }),
      closed = next.items.find((item) => item.policyKey === oldRow.key)!;
    assert.equal(closed.accrualDueMinutes, 0);
    assert.equal(closed.availableMinutes, 0);
    assert.equal(closed.closedToAccountId, result.id);
    assert.equal(
      (
        await db()
          .select()
          .from(legacyBalances)
          .where(
            and(
              eq(legacyBalances.companyId, f.company.id),
              eq(legacyBalances.year, 2027)
            )
          )
      ).length,
      0,
      'GET cannot create a next-year old ledger'
    );
  } finally {
    t.mock.timers.reset();
  }
});
test('EDI06 a policy cannot swap annual and monthly claim namespaces on the same key', async () => {
  const f = await setup({
    entitlementMode: 'annual',
    funding: { ...definition.funding!, grantTicks: 4 },
  });
  const [p] = await db()
    .select()
    .from(policies)
    .where(eq(policies.id, f.policyId));
  await assert.rejects(async () => {
    const draft = await manage(f.admin, 'policy.save', {
      id: p.id,
      version: p.version,
      definition: { ...f.definition, entitlementMode: 'monthly' },
      idempotencyKey: randomUUID(),
    });
    await manage(f.admin, 'policy.publish', {
      id: draft.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
  }, /mode|entitlement|immutable|change/i);
});
