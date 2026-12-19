import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  EntitlementAccountSummary,
  EntitlementAccrualPreview,
  EntitlementGrantInput,
  EntitlementGrantPreview,
  EntitlementMaintenancePreview,
  EntitlementMutationResult,
  LeaveRevocation,
  LegacyEntitlementTransferPreview,
} from '../src/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '../src/config/hr/leave-management';
import {
  coreCommand,
  db,
  fixture,
  getContext,
  measured,
  type Fixture,
} from './helpers/hr-roster-fixture';

const {
  leaveManagementCommand: manage,
  preview,
  balances,
} = await import('../src/modules/hr/leave-management');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
const { getLeaveEntitlements: get, leaveEntitlementCommand: command } =
  await import('../src/modules/hr/leave-entitlements');
const { hrLeavePolicy, hrLeaveBalance, hrLeaveManagedRequest } =
  await import('../src/config/db/hr-leave-management-schema');
const {
  hrLeaveEntitlementAccount: accounts,
  hrLeaveEntitlementAllocation: entitlementAllocations,
  hrLeaveEntitlementLot: lots,
  hrLeaveEntitlementEvent: events,
  hrLeaveEntitlementCycle: cycles,
  hrLeaveRevocation: revocations,
} = await import('../src/config/db/hr-leave-entitlement-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');

const definition: LeavePolicyDefinition = {
  code: 'FUNDED',
  name: 'Synthetic funded leave',
  leaveType: 'other',
  dailyMinutes: 480,
  dayStartTime: '09:00',
  workWeek: [1, 2, 3, 4, 5, 6, 7],
  entitlementMode: 'manual',
  annualGrantMinutes: 0,
  monthlyAccrualMinutes: 0,
  allowNegative: false,
  allowedUnits: ['day', 'half_day', 'hours'],
  funding: {
    kind: 'entitlement_lots',
    unit: 'minute',
    grantTicks: 0,
    grantStartOn: '2026-01-01',
    automaticExpiry: { kind: 'none' },
    carry: {
      enabled: true,
      ratioBasisPoints: 5000,
      capTicks: 300,
      validMonths: 6,
      maxGenerations: 1,
    },
    manualSourceKind: 'manual_confirmation',
    electionGroup: 'synthetic',
    applicabilityNote: 'Explicit synthetic test policy, not statutory defaults',
  },
};
async function policy(
  f: Pick<Fixture, 'admin'>,
  patch: Partial<LeavePolicyDefinition> = {}
) {
  const result = await manage(f.admin, 'policy.save', {
    definition: { ...definition, ...patch },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: result.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const [p] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(eq(hrLeavePolicy.id, result.id));
  return p;
}
async function setup(patch: Partial<LeavePolicyDefinition> = {}) {
  const f = await fixture(2),
    p = await policy(f, patch);
  const flow = await manage(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic single HR review',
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
  return { ...f, policy: p };
}
type F = Awaited<ReturnType<typeof setup>>;
async function grant(f: F, patch: Partial<EntitlementGrantInput> = {}) {
  const input: EntitlementGrantInput = {
    personId: f.people[0].id,
    policyId: f.policy.id,
    ticks: 960,
    validFrom: '2035-01-01',
    expiresOn: null,
    source: { kind: 'manual_confirmation', reference: randomUUID() },
    applicabilityBasis: 'Synthetic eligibility explicitly confirmed',
    reason: 'Synthetic grant',
    ...patch,
  };
  const p = (await command(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  assert.equal(p.canConfirm, true, JSON.stringify(p.blockers));
  const data = {
      ...input,
      fingerprint: p.fingerprint,
      idempotencyKey: randomUUID(),
    },
    r = (await command(
      f.admin,
      'grant.confirm',
      data
    )) as EntitlementMutationResult;
  return { input, preview: p, data, result: r };
}

test('HTTP grant refuses a revoked session before its atomic write and can retry after sign-in', async () => {
  const f = await setup();
  const input: EntitlementGrantInput = {
    personId: f.people[0].id,
    policyId: f.policy.id,
    ticks: 480,
    validFrom: '2035-01-01',
    expiresOn: null,
    source: { kind: 'manual_confirmation', reference: randomUUID() },
    applicabilityBasis: 'Synthetic eligibility',
    reason: 'Synthetic grant',
  };
  const preview = (await command(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  assert.equal(preview.canConfirm, true);
  const data = {
    ...input,
    fingerprint: preview.fingerprint,
    idempotencyKey: randomUUID(),
  };
  const { session } = await import('../src/config/db/schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } = await import('../src/routes/api/hr/leave-entitlements');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const post = (value: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/leave-entitlements', {
        method: 'POST',
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(`${value}.${createHmac('sha256', process.env.AUTH_SECRET!).update(value).digest('base64')}`)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'grant.confirm',
          data,
        }),
      }),
    });
  const q = db(),
    original = q.batch;
  const auditBefore = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return original.call(q, statements);
  };
  try {
    assert.equal((await post(token)).status, 409);
    assert.equal(injected, true);
  } finally {
    q.batch = original;
  }
  assert.equal(
    (await q.select().from(lots).where(eq(lots.personId, f.people[0].id)))
      .length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(accounts)
        .where(eq(accounts.personId, f.people[0].id))
    ).length,
    0
  );
  assert.equal(
    (await q.select().from(events).where(eq(events.companyId, f.company.id)))
      .length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, f.company.id))
    ).length,
    auditBefore.length
  );
  const renewed = randomUUID();
  await q.insert(session).values({
    id: renewed,
    token: renewed,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  assert.equal((await post(renewed)).ok, true);
  assert.equal((await post(renewed)).ok, true);
  assert.equal(
    (await q.select().from(lots).where(eq(lots.personId, f.people[0].id)))
      .length,
    1
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    1
  );
  for (const mode of ['post', 'receipt'] as const) {
    const replayToken = randomUUID();
    await q.insert(session).values({
      id: replayToken,
      token: replayToken,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        await q.delete(session).where(eq(session.id, replayToken));
      }
      return original.call(q, statements);
    };
    try {
      const cookie = `${cookieName}=${encodeURIComponent(`${replayToken}.${createHmac('sha256', process.env.AUTH_SECRET!).update(replayToken).digest('base64')}`)}`;
      const response =
        mode === 'post'
          ? await post(replayToken)
          : await GET({
              request: new Request(
                `http://localhost:3000/api/hr/leave-entitlements?${new URLSearchParams({ companyId: f.company.id, view: 'receipt', requestKey: data.idempotencyKey })}`,
                { headers: { cookie } }
              ),
            });
      assert.equal(response.status, 409);
      assert.equal(revoked, true);
    } finally {
      q.batch = original;
    }
  }
});

test('HTTP entitlement account and accrual preview withhold data after session revocation during reading', async () => {
  const f = await setup();
  await grant(f);
  const [account] = await db()
    .select()
    .from(accounts)
    .where(eq(accounts.personId, f.people[0].id));
  assert.ok(account);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } = await import('../src/routes/api/hr/leave-entitlements');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    original = q.batch;
  for (const mode of ['account', 'preview'] as const) {
    const token = randomUUID();
    await q.insert(session).values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
    const request = () =>
      mode === 'account'
        ? GET({
            request: new Request(
              `http://localhost:3000/api/hr/leave-entitlements?${new URLSearchParams({ companyId: f.company.id, view: 'account', id: account.id })}`,
              { headers: { cookie } }
            ),
          })
        : POST({
            request: new Request(
              'http://localhost:3000/api/hr/leave-entitlements',
              {
                method: 'POST',
                headers: {
                  cookie,
                  origin: 'http://localhost:3000',
                  'content-type': 'application/json',
                },
                body: JSON.stringify({
                  companyId: f.company.id,
                  action: 'accrual.preview',
                  data: { personId: f.people[0].id, policyId: f.policy.id },
                }),
              }
            ),
          });
    const normal = await request();
    assert.equal(normal.status, 200);
    assert.ok((await normal.text()).includes(f.people[0].name));
    let revoked = false;
    q.batch = async function (statements: any[]) {
      const result = await original.call(q, statements);
      if (!revoked) {
        revoked = true;
        await q.delete(session).where(eq(session.id, token));
      }
      return result;
    };
    try {
      const response = await request();
      assert.equal(revoked, true);
      assert.equal(response.status, 409);
      assert.ok(!(await response.text()).includes(f.people[0].name));
    } finally {
      q.batch = original;
    }
  }
});

test('HTTP managed leave submission cannot commit after the employee session is revoked', async () => {
  const f = await setup();
  await grant(f);
  const input = {
    policyId: f.policy.id,
    leaveType: 'other' as const,
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    unit: 'day' as const,
  };
  const p = await preview(f.employee, input);
  assert.equal(p.canSubmit, true);
  const data = {
    ...input,
    reason: 'Synthetic leave',
    idempotencyKey: randomUUID(),
    fundingFingerprint: p.funding!.fingerprint,
  };
  const { session } = await import('../src/config/db/schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/mobile/leave');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    original = q.batch;
  const token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const post = (value: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/mobile/leave', {
        method: 'POST',
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(`${value}.${createHmac('sha256', process.env.AUTH_SECRET!).update(value).digest('base64')}`)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'submit',
          data,
        }),
      }),
    });
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((s: any) =>
        /insert\s+into\s+["`]?hr_operation_receipt/i.test(s.toSQL?.().sql ?? '')
      )
    ) {
      injected = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return original.call(q, statements);
  };
  try {
    const response = await post(token);
    assert.equal(injected, true);
    assert.equal(response.status, 401);
  } finally {
    q.batch = original;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.personId, f.people[0].id))
    ).length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(entitlementAllocations)
        .where(eq(entitlementAllocations.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  const renewed = randomUUID();
  await q.insert(session).values({
    id: renewed,
    token: renewed,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  assert.equal((await post(renewed)).status, 200);
  assert.equal((await post(renewed)).status, 200);
  assert.equal(
    (
      await q
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.personId, f.people[0].id))
    ).length,
    1
  );
  assert.equal(
    (
      await q
        .select()
        .from(entitlementAllocations)
        .where(eq(entitlementAllocations.companyId, f.company.id))
    ).length,
    1
  );
  const [leave] = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.personId, f.people[0].id));
  let replayRevoked = false;
  q.batch = async function (statements: any[]) {
    if (!replayRevoked) {
      replayRevoked = true;
      await q.delete(session).where(eq(session.id, renewed));
    }
    return original.call(q, statements);
  };
  try {
    const replay = await post(renewed);
    assert.equal(replayRevoked, true);
    assert.equal(replay.status, 401);
  } finally {
    q.batch = original;
  }
  const reviewToken = randomUUID();
  await q.insert(session).values({
    id: reviewToken,
    token: reviewToken,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const review = (value: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/mobile/leave', {
        method: 'POST',
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(`${value}.${createHmac('sha256', process.env.AUTH_SECRET!).update(value).digest('base64')}`)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'review',
          data: {
            id: leave.id,
            version: 1,
            decision: 'approved',
            reason: 'Approved for synthetic test',
          },
        }),
      }),
    });
  const beforeLots = await q
    .select()
    .from(lots)
    .where(eq(lots.personId, f.people[0].id));
  let reviewRevoked = false;
  q.batch = async function (statements: any[]) {
    if (
      !reviewRevoked &&
      statements.some((s: any) =>
        /insert\s+into\s+["`]?hr_audit_log/i.test(s.toSQL?.().sql ?? '')
      )
    ) {
      reviewRevoked = true;
      await q.delete(session).where(eq(session.id, reviewToken));
    }
    return original.call(q, statements);
  };
  try {
    const response = await review(reviewToken);
    assert.equal(reviewRevoked, true);
    assert.equal(response.status, 401);
  } finally {
    q.batch = original;
  }
  const [stillPending] = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, leave.id));
  assert.equal(stillPending.status, 'pending');
  assert.deepEqual(
    await q.select().from(lots).where(eq(lots.personId, f.people[0].id)),
    beforeLots
  );
  const nextReviewToken = randomUUID();
  await q.insert(session).values({
    id: nextReviewToken,
    token: nextReviewToken,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  assert.equal((await review(nextReviewToken)).status, 200);
  const [approved] = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, leave.id));
  assert.equal(approved.status, 'approved');
  assert.equal((await review(nextReviewToken)).status, 409);
});

test('HTTP withdrawal rejects a revoked session without releasing entitlement and recovers once', async () => {
  const f = await setup();
  await grant(f);
  const application = await apply(f);
  const { session } = await import('../src/config/db/schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/mobile/leave');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    original = q.batch,
    token = randomUUID(),
    idempotencyKey = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const post = (value: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/mobile/leave', {
        method: 'POST',
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(`${value}.${createHmac('sha256', process.env.AUTH_SECRET!).update(value).digest('base64')}`)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'cancel',
          data: { id: application.id, version: 1, idempotencyKey },
        }),
      }),
    });
  const beforeLots = await q
    .select()
    .from(lots)
    .where(eq(lots.personId, f.people[0].id));
  const beforeEvents = await q
    .select()
    .from(events)
    .where(eq(events.companyId, f.company.id));
  assert.equal(
    beforeLots.reduce((n: number, x: any) => n + x.reservedTicks, 0),
    480
  );
  let revoked = false;
  q.batch = async function (statements: any[]) {
    if (
      !revoked &&
      statements.some((s: any) =>
        /insert\s+into\s+["`]?hr_operation_receipt/i.test(s.toSQL?.().sql ?? '')
      )
    ) {
      revoked = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return original.call(q, statements);
  };
  try {
    const response = await post(token);
    assert.equal(revoked, true);
    assert.equal(response.status, 401);
  } finally {
    q.batch = original;
  }
  const [pending] = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, application.id));
  assert.equal(pending.status, 'pending');
  assert.deepEqual(
    await q.select().from(lots).where(eq(lots.personId, f.people[0].id)),
    beforeLots
  );
  assert.deepEqual(
    await q.select().from(events).where(eq(events.companyId, f.company.id)),
    beforeEvents
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, idempotencyKey))
    ).length,
    0
  );
  const renewed = randomUUID();
  await q.insert(session).values({
    id: renewed,
    token: renewed,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  assert.equal((await post(renewed)).status, 200);
  assert.equal((await post(renewed)).status, 200);
  const [cancelled] = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, application.id));
  assert.equal(cancelled.status, 'cancelled');
  const afterLots = await q
    .select()
    .from(lots)
    .where(eq(lots.personId, f.people[0].id));
  assert.equal(
    afterLots.reduce((n: number, x: any) => n + x.reservedTicks, 0),
    0
  );
  assert.equal(
    afterLots.reduce((n: number, x: any) => n + x.usedTicks, 0),
    0
  );
  const releases = await q
    .select()
    .from(events)
    .where(
      and(eq(events.companyId, f.company.id), eq(events.reservedDelta, -480))
    );
  assert.equal(releases.length, 1);
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, idempotencyKey))
    ).length,
    1
  );
  let replayRevoked = false;
  q.batch = async function (statements: any[]) {
    if (!replayRevoked) {
      replayRevoked = true;
      await q.delete(session).where(eq(session.id, renewed));
    }
    return original.call(q, statements);
  };
  try {
    const replay = await post(renewed);
    assert.equal(replayRevoked, true);
    assert.equal(replay.status, 401);
  } finally {
    q.batch = original;
  }
  assert.equal(
    (
      await q
        .select()
        .from(events)
        .where(
          and(
            eq(events.companyId, f.company.id),
            eq(events.reservedDelta, -480)
          )
        )
    ).length,
    1
  );
});

test('HTTP withdrawal keeps membership changes distinct from expired sessions', async () => {
  const f = await setup();
  await grant(f);
  const application = await apply(f);
  const { session } = await import('../src/config/db/schema');
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/mobile/leave');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    original = q.batch,
    token = randomUUID(),
    key = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const request = new Request('http://localhost:3000/api/hr/mobile/leave', {
    method: 'POST',
    headers: {
      cookie: `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`,
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      companyId: f.company.id,
      action: 'cancel',
      data: { id: application.id, version: 1, idempotencyKey: key },
    }),
  });
  const beforeLots = await q
    .select()
    .from(lots)
    .where(eq(lots.personId, f.people[0].id));
  let changed = false;
  q.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((s: any) =>
        /insert\s+into\s+["`]?hr_operation_receipt/i.test(s.toSQL?.().sql ?? '')
      )
    ) {
      changed = true;
      await q
        .update(hrMembership)
        .set({ active: false, version: sql`${hrMembership.version}+1` })
        .where(eq(hrMembership.id, f.employee.membershipId));
    }
    return original.call(q, statements);
  };
  try {
    const response = await POST({ request });
    assert.equal(changed, true);
    assert.equal(response.status, 409);
  } finally {
    q.batch = original;
  }
  const [pending] = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, application.id));
  assert.equal(pending.status, 'pending');
  assert.deepEqual(
    await q.select().from(lots).where(eq(lots.personId, f.people[0].id)),
    beforeLots
  );
  assert.equal(
    (await q.select().from(session).where(eq(session.id, token))).length,
    1
  );
});

test('entitlement policy references preserve configured names without changing grant behavior or tenant scope', async () => {
  const f = await setup({
    name: 'Original policy',
    nameTranslations: { zh: '中文假期', bn: 'বাংলা ছুটি' },
  });
  const other = await setup();
  const config: any = await get(f.admin, { view: 'configuration' });
  const selected = config.policies.find((p: any) => p.id === f.policy.id);
  assert.equal(selected.name, 'Original policy');
  assert.deepEqual(selected.nameTranslations, {
    zh: '中文假期',
    bn: 'বাংলা ছুটি',
  });
  assert.ok(!config.policies.some((p: any) => p.id === other.policy.id));
  const g = await grant(f);
  assert.deepEqual(g.preview.policy.nameTranslations, {
    zh: '中文假期',
    bn: 'বাংলা ছুটি',
  });
  assert.ok(g.result.id);
  const legacy = await manage(f.admin, 'policy.save', {
    definition: {
      ...definition,
      code: 'OLD_I18N',
      name: 'Old policy',
      nameTranslations: { zh: '旧假期' },
      funding: undefined,
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: legacy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const candidates: any = await get(f.admin, {
    view: 'legacyPolicies',
    personId: f.people[0].id,
  });
  assert.deepEqual(
    candidates.items.find((p: any) => p.code === 'OLD_I18N').nameTranslations,
    { zh: '旧假期' }
  );
  await assert.rejects(() =>
    get(f.admin, { view: 'legacyPolicies', personId: other.people[0].id })
  );
});
async function apply(
  f: F,
  on = '2035-06-15',
  unit: 'day' | 'half_day' = 'day'
) {
  const input = {
      policyId: f.policy.id,
      leaveType: 'other' as const,
      startOn: on,
      endOn: on,
      unit,
      ...(unit === 'half_day' ? { halfDay: 'am' as const } : {}),
    },
    p = await preview(f.employee, input);
  assert.equal(p.canSubmit, true, JSON.stringify(p.blockers));
  const data = {
      ...input,
      reason: 'Synthetic leave',
      idempotencyKey: randomUUID(),
      fundingFingerprint: p.funding!.fingerprint,
    },
    r = await leaveCommand(f.employee, 'submit', data);
  return { id: r.id, data, preview: p };
}
test('HTTP leave reads withhold data when the session is revoked before their final guard', async () => {
  const f = await setup();
  await grant(f);
  const applied = await apply(f);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/mobile/leave');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db();
  for (const scenario of [
    {
      userId: f.employee.userId,
      query: 'scope=mine',
      contains: 'Synthetic leave',
    },
    {
      userId: f.admin.userId,
      query: 'scope=review',
      contains: 'Synthetic leave',
    },
    {
      userId: f.employee.userId,
      query: 'view=withdrawal-recovery-capability',
      contains: f.people[0].id,
    },
    {
      userId: f.employee.userId,
      query: `view=approval-availability&requestId=${applied.id}&version=1`,
      contains: 'not_detected',
    },
  ]) {
    const token = randomUUID();
    await q.insert(session).values({
      id: token,
      token,
      userId: scenario.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
    const read = () =>
      GET({
        request: new Request(
          `http://localhost:3000/api/hr/mobile/leave?companyId=${f.company.id}&${scenario.query}`,
          { headers: { cookie } }
        ),
      });
    const baseline = await read();
    assert.equal(baseline.status, 200, scenario.query);
    assert.match(baseline.headers.get('cache-control') || '', /no-store/);
    assert.ok(
      (await baseline.text()).includes(scenario.contains),
      scenario.query
    );
    const original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await q.delete(session).where(eq(session.id, token));
      }
      return original.call(q, statements);
    };
    try {
      const response = await read();
      const body = await response.text();
      assert.equal(injected, true, scenario.query);
      assert.equal(response.status, 401, scenario.query);
      assert.equal(body.includes(scenario.contains), false, scenario.query);
    } finally {
      q.batch = original;
    }
  }
});

test('HTTP approval availability rejects a request version changed before its final guard', async () => {
  const f = await setup();
  await grant(f);
  const applied = await apply(f);
  const { session } = await import('../src/config/db/schema');
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/mobile/leave');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const read = (version: number) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/mobile/leave?companyId=${f.company.id}&view=approval-availability&requestId=${applied.id}&version=${version}`,
        { headers: { cookie } }
      ),
    });
  const before = await read(1);
  assert.equal(before.status, 200);
  assert.equal((await before.json()).data.status, 'not_detected');
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrLeaveRequest)
        .set({ version: 2 })
        .where(eq(hrLeaveRequest.id, applied.id));
    }
    return original.call(q, statements);
  };
  try {
    const response = await read(1);
    const body = await response.text();
    assert.equal(injected, true);
    assert.equal(response.status, 409);
    assert.equal(body.includes('not_detected'), false);
  } finally {
    q.batch = original;
  }
  const refreshed = await read(2);
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).data.status, 'not_detected');
});

test('HTTP review list withholds a request when its reviewer assignment disappears during reading', async () => {
  const f = await setup();
  await grant(f);
  const request = await apply(f);
  const { session } = await import('../src/config/db/schema');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/mobile/leave');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const read = () =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/mobile/leave?companyId=${f.company.id}&scope=review`,
        { headers: { cookie } }
      ),
    });
  const baseline = await read();
  assert.equal(baseline.status, 200);
  assert.ok((await baseline.text()).includes('Synthetic leave'));
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .delete(hrLeaveApprovalTask)
        .where(
          and(
            eq(hrLeaveApprovalTask.companyId, f.company.id),
            eq(hrLeaveApprovalTask.requestId, request.id),
            eq(hrLeaveApprovalTask.userId, f.admin.userId)
          )
        );
    }
    return original.call(q, statements);
  };
  try {
    const response = await read();
    const body = await response.text();
    assert.equal(injected, true);
    assert.equal(response.status, 409);
    assert.equal(body.includes('Synthetic leave'), false);
  } finally {
    q.batch = original;
  }
});

async function account(f: F) {
  return (await get(f.employee, { view: 'accounts' })) as {
    items: EntitlementAccountSummary[];
  };
}

test('roster entitlement reads, grant replay and receipt require negotiated capability', async () => {
  const f = await setup();
  const g = await grant(f);
  const [row] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(eq(hrLeavePolicy.id, f.policy.id));
  const originalGate = process.env.HR_ROSTER_LEAVE_TEST_GATE;
  try {
    process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
    // Synthetic future-policy fixture: no production schema or data is changed.
    await db()
      .update(hrLeavePolicy)
      .set({
        definitionJson: JSON.stringify({
          ...JSON.parse(row.definitionJson),
          calculation: { mode: 'roster' },
        }),
      })
      .where(eq(hrLeavePolicy.id, row.id));
    await assert.rejects(
      get(f.employee, { view: 'accounts' }),
      /update your client/i
    );
    await assert.rejects(
      command(f.admin, 'grant.confirm', g.data),
      /update your client/i
    );
    await assert.rejects(
      get(f.admin, { view: 'receipt', requestKey: g.data.idempotencyKey }),
      /update your client/i
    );
    const listed = (await get(f.employee, { view: 'accounts' }, true)) as {
      items: EntitlementAccountSummary[];
    };
    assert.equal(listed.items[0].calculationMode, 'roster');
    assert.deepEqual(
      await command(f.admin, 'grant.confirm', g.data, true),
      g.result
    );
    assert.deepEqual(
      await get(
        f.admin,
        { view: 'receipt', requestKey: g.data.idempotencyKey },
        true
      ),
      g.result
    );
    delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    await assert.rejects(
      get(f.employee, { view: 'accounts' }, true),
      /update your client/i
    );
  } finally {
    if (originalGate === undefined)
      delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    else process.env.HR_ROSTER_LEAVE_TEST_GATE = originalGate;
    await db()
      .update(hrLeavePolicy)
      .set({ definitionJson: row.definitionJson })
      .where(eq(hrLeavePolicy.id, row.id));
  }
});

test('a funded account prevents policy calculation basis changes even without a leave request', async () => {
  const f = await setup();
  await grant(f);
  const originalGate = process.env.HR_ROSTER_LEAVE_TEST_GATE;
  try {
    process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
    const draft = await manage(f.admin, 'policy.save', {
      id: f.policy.id,
      version: f.policy.version,
      definition: {
        ...definition,
        allowedUnits: ['day', 'half_day'],
        calculation: {
          mode: 'roster',
          publicHolidays: 'exclude',
          breaks: 'exclude',
          restDays: 'exclude',
          halfDay: 'paid_minutes',
        },
      },
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      manage(f.admin, 'policy.publish', {
        id: draft.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
      /cannot change its calculation basis/i
    );
  } finally {
    if (originalGate === undefined)
      delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    else process.env.HR_ROSTER_LEAVE_TEST_GATE = originalGate;
  }
});

test('fixed entitlement configuration remains usable when the tenant has a roster policy', async () => {
  const f = await setup();
  const roster = await policy(f, { code: 'SYNTHETIC-ROSTER' });
  const oldGate = process.env.HR_ROSTER_LEAVE_TEST_GATE;
  try {
    process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
    await db()
      .update(hrLeavePolicy)
      .set({
        definitionJson: JSON.stringify({
          ...JSON.parse(roster.definitionJson),
          calculation: { mode: 'roster' },
        }),
      })
      .where(eq(hrLeavePolicy.id, roster.id));
    const old: any = await get(f.employee, { view: 'configuration' });
    assert.ok(old.policies.some((p: any) => p.id === f.policy.id));
    assert.ok(!old.policies.some((p: any) => p.id === roster.id));
    const upgraded: any = await get(
      f.employee,
      { view: 'configuration' },
      true
    );
    assert.equal(
      upgraded.policies.find((p: any) => p.id === roster.id)?.calculationMode,
      'roster'
    );
    await db()
      .update(hrLeavePolicy)
      .set({
        definitionJson: JSON.stringify({
          ...JSON.parse(roster.definitionJson),
          calculation: { mode: 'roster' },
          eligibility: {
            mode: 'all',
            personIds: [f.people[1].id],
            departmentIds: [],
            positionIds: [],
            requireEmployment: false,
            waitingDays: 0,
          },
        }),
      })
      .where(eq(hrLeavePolicy.id, roster.id));
    const excluded: any = await get(
      f.employee,
      { view: 'configuration' },
      true
    );
    assert.ok(!excluded.policies.some((p: any) => p.id === roster.id));
    const manager: any = await get(f.admin, { view: 'configuration' }, true);
    assert.ok(manager.policies.some((p: any) => p.id === roster.id));
    const other = await fixture();
    const foreign: any = await get(
      other.admin,
      { view: 'configuration' },
      true
    );
    assert.ok(!foreign.policies.some((p: any) => p.id === roster.id));
    delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    const disabled: any = await get(
      f.employee,
      { view: 'configuration' },
      true
    );
    assert.ok(!disabled.policies.some((p: any) => p.id === roster.id));
  } finally {
    if (oldGate === undefined) delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    else process.env.HR_ROSTER_LEAVE_TEST_GATE = oldGate;
  }
});

test('retired roster funded accounts remain readable without enabling new grants or accrual', async () => {
  const f = await setup(),
    g = await grant(f);
  const [row] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(eq(hrLeavePolicy.id, f.policy.id));
  const originalGate = process.env.HR_ROSTER_LEAVE_TEST_GATE;
  try {
    process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
    await db()
      .update(hrLeavePolicy)
      .set({
        isCurrent: false,
        definitionJson: JSON.stringify({
          ...JSON.parse(row.definitionJson),
          calculation: { mode: 'roster' },
        }),
      })
      .where(eq(hrLeavePolicy.id, row.id));
    const { discoverLeaveFormats } =
      await import('../src/modules/hr/leave-management/capabilities');
    const capability = await discoverLeaveFormats(
      f.employee,
      'fixed-v1,roster-v2'
    );
    assert.equal(capability.roster.read, true);
    assert.equal(capability.roster.submit, false);
    await assert.rejects(
      get(f.employee, { view: 'accounts' }),
      /update your client/i
    );
    const page = (await get(f.employee, { view: 'accounts' }, true)) as {
      items: EntitlementAccountSummary[];
    };
    assert.equal(page.items[0].calculationMode, 'roster');
    assert.equal(page.items[0].canAccrue, false);
    const details: any = await get(
      f.admin,
      { view: 'lot', id: g.result.id },
      true
    );
    assert.equal(details.lot.calculationMode, 'roster');
    assert.equal(details.lot.canReverse, false);
    assert.deepEqual(
      await get(
        f.admin,
        { view: 'receipt', requestKey: g.data.idempotencyKey },
        true
      ),
      g.result
    );
    await assert.rejects(
      command(f.admin, 'grant.preview', g.input, true),
      /current|policy/i
    );
    await assert.rejects(
      command(f.admin, 'grant.confirm', g.data, true),
      /current|policy/i
    );
    await assert.rejects(
      command(
        f.admin,
        'grant.reverse',
        {
          id: g.result.id,
          version: g.result.version,
          reason: 'Synthetic',
          idempotencyKey: randomUUID(),
        },
        true
      ),
      /policy/i
    );
    const foreign = await fixture();
    assert.equal(
      (await discoverLeaveFormats(foreign.admin, 'fixed-v1,roster-v2')).roster
        .read,
      false
    );
    await assert.rejects(
      get(foreign.admin, { view: 'lot', id: g.result.id }, true),
      /not found/i
    );
  } finally {
    if (originalGate === undefined)
      delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    else process.env.HR_ROSTER_LEAVE_TEST_GATE = originalGate;
    await db()
      .update(hrLeavePolicy)
      .set({ isCurrent: row.isCurrent, definitionJson: row.definitionJson })
      .where(eq(hrLeavePolicy.id, row.id));
  }
});

test('internal roster minute funding uses real FEFO lots and frozen allocation transitions', async () => {
  const f = await setup();
  await grant(f, { ticks: 960 });
  const { scheduleCommand } = await import('../src/modules/hr/scheduling');
  const { compareRosterWithCurrentPolicy } =
    await import('../src/modules/hr/leave-management/roster-source-candidate');
  const { prepareFunding, reserveFundingSteps, prepareFundingTransition } =
    await import('../src/modules/hr/leave-entitlements/funding');
  const { atomic } = await import('../src/core/db/atomic');
  await scheduleCommand(f.admin, 'assignment.save', {
    personId: f.people[0].id,
    shiftId: f.shift.id,
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    idempotencyKey: randomUUID(),
  });
  const input = {
    policyId: f.policy.id,
    leaveType: 'other' as const,
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    unit: 'day' as const,
  };
  const comparison = await compareRosterWithCurrentPolicy(f.employee, input);
  assert.equal(comparison.rosterSegments.length, 2);
  assert.equal(comparison.rosterMinutes, 480);
  assert.equal(comparison.rosterFunding?.requiredTicks, 480);
  const old = await prepareFunding(
    f.employee,
    f.policy,
    input,
    comparison.rosterSegments
  );
  assert.ok(
    old.projection.blockers.length > 0,
    'fixed policy must keep rejecting same-day multi-segment input'
  );
  const prepared = await prepareFunding(
    f.employee,
    f.policy,
    input,
    comparison.rosterSegments,
    { internalRosterMinutes: true }
  );
  assert.equal(prepared.projection.blockers.length, 0);
  assert.equal(prepared.persisted.length, 1);
  assert.equal(prepared.persisted[0].ticks, 480);
  const stale = await prepareFunding(
    f.employee,
    f.policy,
    input,
    comparison.rosterSegments,
    { internalRosterMinutes: true }
  );
  await assert.rejects(
    () =>
      prepareFunding(
        f.employee,
        f.policy,
        { ...input, startOn: '2035-12-31', endOn: '2035-12-31' },
        [
          {
            date: '2036-01-01',
            startMinute: 0,
            endMinute: 60,
            chargeMinutes: 60,
          },
        ],
        { internalRosterMinutes: true }
      ),
    /year and shift attribution/i
  );
  const requestId = randomUUID();
  await atomic((q) => [
    ...comparison.rosterGuards(),
    q.insert(hrLeaveRequest).values({
      id: requestId,
      companyId: f.company.id,
      personId: f.people[0].id,
      userId: f.employee.userId,
      leaveType: 'other',
      startOn: input.startOn,
      endOn: input.endOn,
      reason: 'Synthetic internal lifecycle',
      status: 'pending',
      createdAt: 1,
      updatedAt: 1,
    }),
    ...reserveFundingSteps(f.employee, prepared, requestId, q),
  ]);
  const staleRequestId = randomUUID();
  await assert.rejects(() =>
    atomic((q) => [
      q.insert(hrLeaveRequest).values({
        id: staleRequestId,
        companyId: f.company.id,
        personId: f.people[0].id,
        userId: f.employee.userId,
        leaveType: 'other',
        startOn: input.startOn,
        endOn: input.endOn,
        reason: 'Stale synthetic request',
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      }),
      ...reserveFundingSteps(f.employee, stale, staleRequestId, q),
    ])
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, staleRequestId))
    ).length,
    0
  );
  let [lot] = await db()
    .select()
    .from(lots)
    .where(eq(lots.companyId, f.company.id));
  assert.equal(lot.reservedTicks, 480);
  const use = await prepareFundingTransition(f.admin, requestId, 'use');
  await atomic((q) => use.build(q));
  [lot] = await db()
    .select()
    .from(lots)
    .where(eq(lots.companyId, f.company.id));
  assert.equal(lot.reservedTicks, 0);
  assert.equal(lot.usedTicks, 480);
  const cancel = await prepareFundingTransition(
    f.admin,
    requestId,
    'reverse_used'
  );
  await atomic((q) => cancel.build(q));
  [lot] = await db()
    .select()
    .from(lots)
    .where(eq(lots.companyId, f.company.id));
  assert.equal(lot.usedTicks, 0);
  const rows = await db()
    .select()
    .from(entitlementAllocations)
    .where(eq(entitlementAllocations.requestId, requestId));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'reversed');
  const dayAccount = await setup({
    allowedUnits: ['day', 'half_day'],
    funding: { ...definition.funding!, unit: 'day' },
  });
  await assert.rejects(
    () =>
      prepareFunding(
        dayAccount.employee,
        dayAccount.policy,
        { ...input, policyId: dayAccount.policy.id },
        comparison.rosterSegments,
        { internalRosterMinutes: true }
      ),
    /minute-based entitlement/i
  );
});

test('funded account includes only its own policy name translations', async () => {
  const f = await setup({ nameTranslations: { zh: '假期权益' } });
  const other = await setup({ nameTranslations: { zh: '另一公司权益' } });
  await grant(f);
  await grant(other);
  const items = (await account(f)).items;
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].policyNameTranslations, { zh: '假期权益' });
});

test('ED13 bounded FEFO uses a sufficient prefix in a 300-live-lot account and reports complete aggregate or capacity honestly', async () => {
  const f = await setup();
  await grant(f, { ticks: 480, expiresOn: '2035-12-31' });
  const [template] = await db()
    .select()
    .from(lots)
    .where(eq(lots.companyId, f.company.id));
  const ids = Array.from({ length: 300 }, () => randomUUID());
  await db().run(
    sql`insert into hr_leave_entitlement_lot(id,company_id,account_id,person_id,valid_from,expires_on,granted_ticks,policy_id,policy_revision,source_kind,source_claim_key,source_json,policy_snapshot_json,applicability_basis,reason,created_by,created_at,updated_at) select value,${f.company.id},${template.accountId},${template.personId},'2035-01-01','2035-06-30',1,${template.policyId},${template.policyRevision},'manual_confirmation','fixture:'||value,'{}',${template.policySnapshotJson},'Synthetic live FEFO capacity fixture','Synthetic fixture',${f.admin.userId},1,1 from json_each(${JSON.stringify(ids)})`
  );
  const input = {
    policyId: f.policy.id,
    leaveType: 'other' as const,
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    unit: 'day' as const,
  };
  const blocked = await measured('funding-preview-300-live-capacity', () =>
    preview(f.employee, input)
  );
  assert.equal(blocked.canSubmit, false);
  assert.equal(blocked.funding!.availableTicks, 780);
  assert.ok(blocked.funding!.blockers.includes('entitlement_capacity'));
  const half = { ...input, unit: 'half_day' as const, halfDay: 'am' as const };
  const p = await measured('funding-preview-300-live-prefix240', () =>
    preview(f.employee, half)
  );
  assert.equal(p.canSubmit, true, JSON.stringify(p.blockers));
  assert.equal(p.funding!.allocations.length, 240);
  assert.equal(p.funding!.availableTicks, 780);
  const row = await measured('funding-submit-240-allocations', () =>
    leaveCommand(f.employee, 'submit', {
      ...half,
      reason: 'Synthetic bounded FEFO',
      fundingFingerprint: p.funding!.fingerprint,
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal((await account(f)).items[0].reservedTicks, 240);
  await measured('funding-cancel-240-allocations', () =>
    leaveCommand(f.employee, 'cancel', { id: row.id, version: 1 })
  );
  assert.equal((await account(f)).items[0].reservedTicks, 0);
  await grant(f, { ticks: 1 });
  assert.equal(
    (await account(f)).items[0].grantedTicks,
    781,
    'grants are not blocked by account historical/live lot count'
  );
});

test('ED14 a payroll approval committed after refund preflight rolls back revocation and funding, while rejection remains available', async () => {
  const f = await setup();
  await grant(f);
  const l = await apply(f);
  await leaveCommand(f.admin, 'review', {
    id: l.id,
    version: 1,
    decision: 'approved',
    reason: 'Original approved',
  });
  const r = (await command(f.employee, 'revocation.request', {
    requestId: l.id,
    version: 2,
    reason: 'Synthetic payroll race',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  const { hrPayroll, hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const q = db(),
    original = q.batch,
    body = {
      id: r.id,
      version: 1,
      decision: 'approved',
      reason: 'Attempt refund',
      idempotencyKey: randomUUID(),
    };
  let injected = false;
  q.batch = async function (statements: any[]) {
    const hasMutation = statements.some(
      (s) =>
        typeof s?.toSQL === 'function' && /^insert|^update/i.test(s.toSQL().sql)
    );
    if (!injected && hasMutation) {
      injected = true;
      await q.insert(hrPayroll).values({
        id: randomUUID(),
        companyId: f.company.id,
        personId: f.people[0].id,
        period: '2035-06',
        grossCents: 1,
        status: 'approved',
        createdBy: f.admin.userId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(command(f.admin, 'revocation.review', body));
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal((await account(f)).items[0].usedTicks, 480);
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, l.id))
    )[0].status,
    'approved'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, body.idempotencyKey))
    ).length,
    0
  );
  const detail = (await get(f.admin, {
    view: 'revocation',
    id: r.id,
  })) as LeaveRevocation;
  assert.equal(detail.canReview, true);
  assert.ok(detail.blockers.length);
  const list = (await get(f.admin, {
    view: 'revocations',
    scope: 'review',
  })) as { items: LeaveRevocation[] };
  assert.equal(list.items[0].canReview, true);
  assert.ok(list.items[0].blockers.length);
  await command(f.admin, 'revocation.review', {
    ...body,
    decision: 'rejected',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await account(f)).items[0].usedTicks, 480);
});

test('ED15 current binding and manager withdrawal invalidate personal reads and prior grant receipts', async () => {
  const f = await setup();
  const g = await grant(f),
    l = await apply(f);
  await coreCommand(f.admin, 'member.save', {
    email: `${f.employee.userId}@roster-integration.example.test`,
    role: 'employee',
    personId: f.people[1].id,
    version: 1,
  });
  await assert.rejects(get(f.employee, { view: 'accounts' }));
  const rebound = await getContext(f.employee.userId, f.company.id);
  await assert.rejects(
    get(rebound, { view: 'lot', id: g.result.id }),
    /not found/
  );
  await assert.rejects(
    get(rebound, { view: 'leaveReceipt', requestKey: l.data.idempotencyKey }),
    /not found/
  );
  await coreCommand(f.admin, 'member.save', {
    email: `${f.foreman.userId}@roster-integration.example.test`,
    role: 'hr',
    version: 1,
  });
  const hr = await getContext(f.foreman.userId, f.company.id);
  const input = {
    ...g.input,
    source: { kind: 'manual_confirmation' as const, reference: randomUUID() },
  };
  const p = (await command(
    hr,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  const body = {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  };
  await command(hr, 'grant.confirm', body);
  await coreCommand(f.admin, 'member.save', {
    email: `${f.foreman.userId}@roster-integration.example.test`,
    role: 'foreman',
    version: 2,
  });
  const revoked = await getContext(hr.userId, f.company.id);
  await assert.rejects(
    get(revoked, { view: 'receipt', requestKey: body.idempotencyKey }),
    /not found/
  );
  await assert.rejects(command(revoked, 'grant.confirm', body), /permission/i);
});

test('ED16 employment added after annual settlement preflight aborts the whole cycle so missing automatic periods remain postable', async () => {
  const f = await setup({
    entitlementMode: 'monthly',
    funding: {
      ...definition.funding!,
      grantTicks: 10,
      grantStartOn: '2025-01-01',
      automaticExpiry: { kind: 'calendar_year_end' },
    },
  });
  const employment = async (start: string, end: string) =>
    db().run(
      sql`insert into hr_employment(id,company_id,person_id,employer_name,status,start_on,end_on,created_at,updated_at) values(${randomUUID()},${f.company.id},${f.people[0].id},'Synthetic confirmed employment','ended',${start},${end},1,1)`
    );
  await employment('2025-01-01', '2025-06-30');
  const input = { personId: f.people[0].id, policyId: f.policy.id },
    p = (await command(
      f.employee,
      'accrual.preview',
      input
    )) as EntitlementAccrualPreview;
  assert.equal(p.periods.length, 6);
  await command(f.employee, 'accrual.apply', {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  });
  const a = (await account(f)).items[0],
    m = (await command(f.admin, 'maintenance.preview', {
      accountId: a.id,
      settleYear: 2025,
    })) as EntitlementMaintenancePreview;
  assert.equal(m.canApply, true, JSON.stringify(m.blockers));
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some(
        (s) =>
          typeof s?.toSQL === 'function' &&
          /^insert|^update/i.test(s.toSQL().sql)
      )
    ) {
      injected = true;
      await employment('2025-07-01', '2025-12-31');
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      command(f.admin, 'maintenance.apply', {
        accountId: a.id,
        settleYear: 2025,
        fingerprint: m.fingerprint,
        reason: 'Attempt premature settlement',
        idempotencyKey: randomUUID(),
      })
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (await db().select().from(cycles).where(eq(cycles.accountId, a.id)))[0]
      .status,
    'open'
  );
  const due = (await command(
    f.employee,
    'accrual.preview',
    input
  )) as EntitlementAccrualPreview;
  assert.equal(due.periods.length, 6);
  assert.equal(due.totalTicks, 60);
});

test('ED08 a zero annual period is recorded without a fake lot and a new rate cannot regrant the same period', async () => {
  const f = await setup({ entitlementMode: 'annual' });
  await db().run(
    sql`insert into hr_employment(id,company_id,person_id,employer_name,status,start_on,created_at,updated_at) values(${randomUUID()},${f.company.id},${f.people[0].id},'Synthetic employer','active','2026-02-01',1,1)`
  );
  const input = { personId: f.people[0].id, policyId: f.policy.id };
  const p = (await command(
    f.employee,
    'accrual.preview',
    input
  )) as EntitlementAccrualPreview;
  assert.equal(p.canApply, true);
  assert.equal(p.totalTicks, 0);
  assert.equal(p.periods.length, 1);
  const body = {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  };
  await command(f.employee, 'accrual.apply', body);
  await command(f.employee, 'accrual.apply', body);
  assert.equal(
    (await db().select().from(lots).where(eq(lots.companyId, f.company.id)))
      .length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(events)
        .where(
          and(
            eq(events.companyId, f.company.id),
            eq(events.kind, 'automatic_period')
          )
        )
    ).length,
    1
  );
  const copied = await manage(f.admin, 'policy.save', {
    id: f.policy.id,
    version: f.policy.version,
    definition: {
      ...definition,
      entitlementMode: 'annual',
      funding: { ...definition.funding!, grantTicks: 600 },
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: copied.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const next = (await command(f.employee, 'accrual.preview', {
    ...input,
    policyId: copied.id,
  })) as EntitlementAccrualPreview;
  assert.equal(next.periods.length, 0);
  assert.equal(next.totalTicks, 0);
});

test('ED09 expiry after reservation preserves final use, while rejection and approved revocation refund to expired', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-01-10T00:00:00Z'),
  });
  const f = await setup();
  await grant(f, {
    ticks: 960,
    validFrom: '2026-01-01',
    expiresOn: '2026-01-31',
  });
  const a = await apply(f, '2026-01-15'),
    b = await apply(f, '2026-01-16');
  t.mock.timers.setTime(Date.parse('2026-02-01T00:00:00Z'));
  await leaveCommand(f.admin, 'review', {
    id: a.id,
    version: 1,
    decision: 'rejected',
    reason: 'Rejected after expiry',
  });
  await leaveCommand(f.admin, 'review', {
    id: b.id,
    version: 1,
    decision: 'approved',
    reason: 'Original reservation remains valid',
  });
  let summary = (await account(f)).items[0];
  assert.equal(summary.expiredTicks, 480);
  assert.equal(summary.usedTicks, 480);
  assert.equal(summary.reservedTicks, 0);
  const r = (await command(f.employee, 'revocation.request', {
    requestId: b.id,
    version: 2,
    reason: 'Reverse approved expired funding',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  await command(f.admin, 'revocation.review', {
    id: r.id,
    version: 1,
    decision: 'approved',
    reason: 'Refund keeps original expiry',
    idempotencyKey: randomUUID(),
  });
  summary = (await account(f)).items[0];
  assert.equal(summary.expiredTicks, 960);
  assert.equal(summary.availableTicks, 0);
  assert.equal(summary.usedTicks, 0);
  assert.deepEqual(
    await leaveCommand(f.employee, 'submit', a.data),
    { id: a.id },
    'posted request replay does not recalculate now-expired funding'
  );
});

test('ED10 more than 250 fully settled historical lots do not block a small current grant or leave request', async () => {
  const f = await setup();
  await grant(f, { ticks: 960 });
  const [template] = await db()
    .select()
    .from(lots)
    .where(eq(lots.companyId, f.company.id));
  const ids = Array.from({ length: 300 }, () => randomUUID());
  // Explicit synthetic historical fixture; this is not 300 grant API executions.
  await db().run(
    sql`insert into hr_leave_entitlement_lot(id,company_id,account_id,person_id,valid_from,expires_on,granted_ticks,expired_ticks,policy_id,policy_revision,source_kind,source_claim_key,source_json,policy_snapshot_json,applicability_basis,reason,created_by,created_at,updated_at) select value,${f.company.id},${template.accountId},${template.personId},'2020-01-01','2020-06-30',1,1,${template.policyId},${template.policyRevision},'manual_confirmation','fixture:'||value,'{}',${template.policySnapshotJson},'Synthetic settled history','Synthetic settled history',${f.admin.userId},1,1 from json_each(${JSON.stringify(ids)})`
  );
  await grant(f, { ticks: 480 });
  await apply(f);
  assert.equal((await account(f)).items[0].reservedTicks, 480);
  const page = (await get(f.employee, {
    view: 'lots',
    accountId: template.accountId,
    page: 7,
    pageSize: 50,
  })) as { total: number; items: unknown[] };
  assert.equal(page.total, 302);
  assert.equal(page.items.length, 2);
});

test('ED11 an expired but unprocessed year-end grant cannot be reversed and inactive manual accounts can still settle', async () => {
  const f = await setup(),
    g = await grant(f, {
      ticks: 500,
      validFrom: '2025-01-01',
      expiresOn: '2025-12-31',
    });
  const detail = (await get(f.admin, { view: 'lot', id: g.result.id })) as any;
  assert.equal(detail.lot.expiredTicks, 0);
  assert.equal(detail.lot.canReverse, false);
  await assert.rejects(
    command(f.admin, 'grant.reverse', {
      id: g.result.id,
      version: 1,
      reason: 'Too late',
      idempotencyKey: randomUUID(),
    }),
    /untouched/
  );
  await coreCommand(f.admin, 'person.save', {
    id: f.people[0].id,
    version: 1,
    fullName: f.people[0].name,
    status: 'inactive',
  });
  const a = (await account(f)).items[0],
    p = (await command(f.admin, 'maintenance.preview', {
      accountId: a.id,
      settleYear: 2025,
    })) as EntitlementMaintenancePreview;
  assert.equal(p.canApply, true, JSON.stringify(p.blockers));
  await command(f.admin, 'maintenance.apply', {
    accountId: a.id,
    settleYear: 2025,
    fingerprint: p.fingerprint,
    reason: 'Settle ended employment entitlement',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await account(f)).items[0].expiredTicks, 500);
});

test('ED12 public-holiday entitlement verifies the whole approved overnight group but counts only the chosen actual holiday', async () => {
  const { quantityFixture, richQuantityDay } =
    await import('./helpers/hr-work-quantities-fixture');
  const f = await quantityFixture(),
    day = '2026-10-01',
    holiday = '2026-10-02';
  await manage(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: [holiday],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  const rich = await richQuantityDay(f, day, { night: true });
  const p = await policy(f, {
    funding: { ...definition.funding!, manualSourceKind: 'approved_ph_work' },
  });
  const input: EntitlementGrantInput = {
    personId: f.person.id,
    policyId: p.id,
    ticks: 480,
    validFrom: holiday,
    expiresOn: null,
    source: {
      kind: 'approved_ph_work',
      holidayOn: holiday,
      calculationId: rich.calculationId,
    },
    reason: 'Synthetic PH election',
    applicabilityBasis:
      'HR explicitly confirms amount, not derived from PH minutes',
  };
  const preview = (await command(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  assert.equal(preview.canConfirm, true, JSON.stringify(preview.blockers));
  assert.equal(preview.source.verifiedRawPhMinutes, 360);
  assert.equal(preview.quantity.ticks, 480);
  assert.equal(rich.timesheetIds.length, 2);
  const result = (await command(f.admin, 'grant.confirm', {
    ...input,
    fingerprint: preview.fingerprint,
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  const copy = await policy(f, {
    code: 'SECOND_PH',
    funding: { ...definition.funding!, manualSourceKind: 'approved_ph_work' },
  });
  const duplicate = (await command(f.admin, 'grant.preview', {
    ...input,
    policyId: copy.id,
  })) as EntitlementGrantPreview;
  assert.equal(duplicate.canConfirm, false);
  const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
  await db()
    .update(hrTimesheet)
    .set({ normalMinutes: 1, version: sql`${hrTimesheet.version}+1` })
    .where(eq(hrTimesheet.id, rich.timesheetIds[0]!));
  await assert.rejects(
    command(f.admin, 'grant.preview', {
      ...input,
      source: {
        kind: 'approved_ph_work',
        holidayOn: holiday,
        calculationId: rich.calculationId,
      },
    }),
    /complete unchanged/
  );
  assert.ok(result.id);
});

test('ED01 minute lots fund real M1 submit, frozen allocation, final use and same-key receipt without legacy balance', async () => {
  const f = await setup(),
    g = await grant(f),
    r = await apply(f);
  let a = (await account(f)).items[0];
  assert.equal(a.reservedTicks, 480);
  assert.equal(a.usedTicks, 0);
  const [m] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, r.id));
  assert.equal(m.balanceId, null);
  assert.equal(m.fundingKind, 'entitlement_lots');
  const frozen = JSON.parse(m.snapshotJson).funding;
  assert.ok(
    frozen.allocations.every(
      (x: any) => x.lotId && x.pendingAccrualPeriod === null
    )
  );
  assert.equal(frozen.coverageMinutes, 480);
  assert.deepEqual(
    await get(f.employee, {
      view: 'leaveReceipt',
      requestKey: r.data.idempotencyKey,
    }),
    { id: r.id }
  );
  assert.deepEqual(await leaveCommand(f.employee, 'submit', r.data), {
    id: r.id,
  });
  await leaveCommand(f.admin, 'review', {
    id: r.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic approval',
  });
  a = (await account(f)).items[0];
  assert.equal(a.reservedTicks, 0);
  assert.equal(a.usedTicks, 480);
  assert.deepEqual(await command(f.admin, 'grant.confirm', g.data), g.result);
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.companyId, f.company.id))
    ).length,
    0
  );
  const b = await balances(f.employee, { year: 2035 });
  assert.equal(b.items.length, 0);
  assert.equal(b.fundingAccounts![0].usedTicks, 480);
});
test('ED02 day ticks remain independent of coverage minutes and stale preview cannot consume twice', async () => {
  const f = await setup({
    allowedUnits: ['day', 'half_day'],
    funding: { ...definition.funding!, unit: 'day' },
  });
  await grant(f, { ticks: 2 });
  const r = await apply(f, '2035-06-15', 'half_day');
  assert.equal(r.preview.durationMinutes, 240);
  assert.equal(r.preview.funding!.requiredTicks, 1);
  assert.equal(r.preview.funding!.ticksPerUnit, 2);
  await assert.rejects(
    leaveCommand(f.employee, 'submit', {
      ...r.data,
      startOn: '2035-06-16',
      endOn: '2035-06-16',
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  await leaveCommand(f.employee, 'cancel', { id: r.id, version: 1 });
  assert.equal(
    (await account(f)).items[0].availableTicks,
    0,
    'future grants are separate from today account balance'
  );
  const l = (await get(f.employee, {
    view: 'lot',
    id: (
      await db().select().from(lots).where(eq(lots.companyId, f.company.id))
    )[0].id,
  })) as any;
  assert.equal(l.lot.reservedTicks, 0);
});
test('ED03 concurrent grants from same PH component are unique across keys and tenants/roles cannot read or mutate', async () => {
  const f = await setup({
    funding: { ...definition.funding!, manualSourceKind: 'public_holiday' },
  });
  await manage(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2035-06-15'],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  const input: EntitlementGrantInput = {
    personId: f.people[0].id,
    policyId: f.policy.id,
    ticks: 480,
    validFrom: '2035-06-15',
    expiresOn: null,
    source: { kind: 'public_holiday', holidayOn: '2035-06-15' },
    applicabilityBasis: 'Synthetic component',
    reason: 'Synthetic',
  };
  const p = (await command(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  const outcome = await Promise.allSettled(
    [1, 2].map(() =>
      command(f.admin, 'grant.confirm', {
        ...input,
        fingerprint: p.fingerprint,
        idempotencyKey: randomUUID(),
      })
    )
  );
  assert.equal(outcome.filter((x) => x.status === 'fulfilled').length, 1);
  const a = (await account(f)).items[0];
  await assert.rejects(
    get(f.finance, { view: 'account', id: a.id }),
    /not found/
  );
  await assert.rejects(
    get(f.foreman, { view: 'lots', accountId: a.id }),
    /not found/
  );
  await assert.rejects(
    command(f.employee, 'grant.preview', input),
    /permission/i
  );
  const other = await fixture(1);
  await assert.rejects(
    get(other.admin, { view: 'account', id: a.id }),
    /not found/
  );
});
test('ED04 approved whole-leave revocation forbids self review, preserves approval metadata and returns original lots once', async () => {
  const f = await setup();
  await grant(f);
  const r = await apply(f);
  await leaveCommand(f.admin, 'review', {
    id: r.id,
    version: 1,
    decision: 'approved',
    reason: 'Original approval retained',
  });
  const [before] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, r.id));
  const rr = (await command(f.employee, 'revocation.request', {
    requestId: r.id,
    version: 2,
    reason: 'Cancel approved leave',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  assert.equal((await account(f)).items[0].usedTicks, 480);
  await assert.rejects(
    command(f.employee, 'revocation.review', {
      id: rr.id,
      version: 1,
      decision: 'approved',
      reason: 'self',
      idempotencyKey: randomUUID(),
    }),
    /permission/i
  );
  const data = {
    id: rr.id,
    version: 1,
    decision: 'approved',
    reason: 'HR revocation approval',
    idempotencyKey: randomUUID(),
  };
  await command(f.admin, 'revocation.review', data);
  await command(f.admin, 'revocation.review', data);
  const [after] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, r.id));
  assert.equal(after.status, 'cancelled');
  assert.equal(after.reviewReason, before.reviewReason);
  assert.equal(after.reviewedAt, before.reviewedAt);
  assert.equal((await account(f)).items[0].usedTicks, 0);
  const detail = (await get(f.employee, {
    view: 'revocation',
    id: rr.id,
  })) as LeaveRevocation;
  assert.equal(detail.refund!.ticks, 480);
  assert.equal(detail.refundDestination, 'original_lots');
});
test('revocation inbox is private, exact, current and tracks withdrawal and both decisions', async () => {
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationSource, notificationView } =
    await import('../src/server/hr/notifications/inbox');
  const f = await setup();
  const foreign = await fixture(1);
  await grant(f);
  const request = await apply(f);
  await leaveCommand(f.admin, 'review', {
    id: request.id,
    version: 1,
    decision: 'approved',
    reason: 'Original approval',
  });
  const submit = () =>
    command(f.employee, 'revocation.request', {
      requestId: request.id,
      version: 2,
      reason: 'PRIVATE-REVOCATION-REASON',
      idempotencyKey: randomUUID(),
    }) as Promise<EntitlementMutationResult>;
  const first = await submit();
  const inbox = async (ctx: typeof f.admin) =>
    (await mobileInbox(ctx)).items.filter(
      (v) => v.sourceType === 'leave_revocation'
    );
  const pending = (await inbox(f.admin)).find((v) => v.sourceId === first.id);
  assert.ok(pending);
  assert.equal(pending.data.status, 'pending');
  assert.equal(
    JSON.stringify(pending).includes('PRIVATE-REVOCATION-REASON'),
    false
  );
  assert.equal(
    (await inbox(f.employee)).some((v) => v.sourceId === first.id),
    false
  );
  assert.equal(
    (await inbox(f.foreman)).some((v) => v.sourceId === first.id),
    false
  );
  assert.equal(
    (await inbox(foreign.admin)).some((v) => v.sourceId === first.id),
    false
  );
  assert.ok(
    (await notificationView(f.admin, { fresh: true })).items.some(
      (v) => v.id === pending.id
    )
  );
  assert.deepEqual(await notificationSource(f.admin, pending.id), {
    type: 'leave_revocation',
    id: first.id,
  });
  await markMobileNoticeRead(f.admin, { id: pending.id });
  assert.ok((await inbox(f.admin)).find((v) => v.id === pending.id)?.readAt);
  await assert.rejects(
    markMobileNoticeRead(foreign.admin, { id: pending.id }),
    /sourceUnavailable/
  );
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const [membership] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, f.company.id),
        eq(hrMembership.userId, f.foreman.userId)
      )
    );
  const email = `${f.foreman.userId}@roster-integration.example.test`;
  await coreCommand(f.admin, 'member.save', {
    email,
    role: 'hr',
    version: membership.version,
  });
  const promoted = await getContext(f.foreman.userId, f.company.id);
  const promotedNotice = (await inbox(promoted)).find(
    (v) => v.sourceId === first.id
  );
  assert.ok(promotedNotice);
  await coreCommand(f.admin, 'member.save', {
    email,
    role: 'foreman',
    version: membership.version + 1,
  });
  assert.equal(
    (await inbox(promoted)).some((v) => v.sourceId === first.id),
    false
  );
  await assert.rejects(
    notificationSource(promoted, promotedNotice.id),
    /sourceUnavailable/
  );
  await assert.rejects(
    markMobileNoticeRead(promoted, { id: promotedNotice.id }),
    /sourceUnavailable/
  );
  await command(f.employee, 'revocation.cancel', {
    id: first.id,
    version: 1,
    reason: 'Withdraw',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await inbox(f.admin)).some((v) => v.id === pending.id),
    false
  );
  await assert.rejects(
    notificationSource(f.admin, pending.id),
    /sourceUnavailable/
  );
  const second = await submit();
  await command(f.admin, 'revocation.review', {
    id: second.id,
    version: 1,
    decision: 'rejected',
    reason: 'Keep leave',
    idempotencyKey: randomUUID(),
  });
  const rejected = (await inbox(f.employee)).find(
    (v) => v.sourceId === second.id
  );
  assert.ok(rejected);
  assert.equal(rejected.data.status, 'rejected');
  assert.equal(rejected.severity, 'important');
  assert.equal(
    (await inbox(f.admin)).some((v) => v.sourceId === second.id),
    false
  );
  assert.deepEqual(await notificationSource(f.employee, rejected.id), {
    type: 'leave_revocation',
    id: second.id,
  });
  const third = await submit();
  await command(f.admin, 'revocation.review', {
    id: third.id,
    version: 1,
    decision: 'approved',
    reason: 'Return leave',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await inbox(f.admin)).some((v) => v.sourceId === third.id),
    false
  );
  assert.equal(
    (await inbox(f.employee)).find((v) => v.sourceId === third.id)?.data.status,
    'approved'
  );
});
test('ED05 annual carry freezes one account-year cap across policy revisions and settles only once', async () => {
  const f = await setup();
  await grant(f, {
    ticks: 500,
    validFrom: '2025-01-01',
    expiresOn: '2025-12-31',
  });
  const copied = await manage(f.admin, 'policy.save', {
    id: f.policy.id,
    version: f.policy.version,
    definition: {
      ...definition,
      funding: {
        ...definition.funding!,
        carry: { ...definition.funding!.carry, capTicks: 900 },
      },
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: copied.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  [f.policy] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(eq(hrLeavePolicy.id, copied.id));
  assert.equal(f.policy.revision, 2);
  await grant(f, {
    ticks: 500,
    validFrom: '2025-02-01',
    expiresOn: '2025-12-31',
  });
  const a = (await account(f)).items[0],
    p = (await command(f.admin, 'maintenance.preview', {
      accountId: a.id,
      settleYear: 2025,
    })) as EntitlementMaintenancePreview;
  assert.equal(p.carryTicks, 300);
  assert.equal(p.expiryTicks, 700);
  assert.equal(p.carriedImmediatelyExpiredTicks, 300);
  const data = {
    accountId: a.id,
    settleYear: 2025,
    fingerprint: p.fingerprint,
    reason: 'Synthetic carry',
    idempotencyKey: randomUUID(),
  };
  await command(f.admin, 'maintenance.apply', data);
  assert.deepEqual(await command(f.admin, 'maintenance.apply', data), {
    id: a.id,
    version: 3,
  });
  const rows = await db()
    .select()
    .from(cycles)
    .where(eq(cycles.accountId, a.id));
  assert.equal(
    rows.find((c: { year: number }) => c.year === 2025)!.status,
    'settled'
  );
  assert.equal((await account(f)).items[0].expiredTicks, 1000);
});
test('ED06 configured annual period posts once and a funded submit posts due and reserves atomically', async () => {
  const f = await setup({
    entitlementMode: 'annual',
    funding: {
      ...definition.funding!,
      grantTicks: 960,
      grantStartOn: '2026-01-01',
    },
  });
  await db().run(
    sql`insert into hr_employment(id,company_id,person_id,employer_name,status,start_on,created_at,updated_at) values(${randomUUID()},${f.company.id},${f.people[0].id},'Synthetic employer','active','2026-02-01',1,1)`
  );
  const p = (await command(f.employee, 'accrual.preview', {
    personId: f.people[0].id,
    policyId: f.policy.id,
  })) as EntitlementAccrualPreview;
  assert.equal(p.totalTicks, 960);
  const r = await apply(f);
  assert.equal(r.preview.funding!.accrualDueTicks, 960);
  assert.equal(r.preview.funding!.allocations[0].lotId, null);
  assert.equal((await account(f)).items[0].reservedTicks, 480);
  assert.equal(
    (
      (await command(f.employee, 'accrual.preview', {
        personId: f.people[0].id,
        policyId: f.policy.id,
      })) as EntitlementAccrualPreview
    ).periods.length,
    0
  );
});
test('ED07 legacy close captures old years permanently and approved old leave refunds to successor without reviving old balance', async () => {
  const f = await setup(),
    old = await policy(f, { code: 'OLD', funding: undefined });
  await manage(f.admin, 'entitlement.adjust', {
    personId: f.people[0].id,
    policyId: old.id,
    year: 2035,
    version: 0,
    mode: 'adjust',
    minutes: 960,
    reason: 'Synthetic legacy allocation',
    idempotencyKey: randomUUID(),
  });
  const r = await leaveCommand(f.employee, 'submit', {
    policyId: old.id,
    leaveType: 'other',
    startOn: '2035-06-15',
    endOn: '2035-06-15',
    reason: 'Old funded leave',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.admin, 'review', {
    id: r.id,
    version: 1,
    decision: 'approved',
    reason: 'Old approved',
  });
  const input = {
      personId: f.people[0].id,
      legacyPolicyKey: old.key,
      targetPolicyId: f.policy.id,
      validFrom: '2035-01-01',
      expiresOn: null,
      automaticGrantStartOn: '2036-01-01',
      reason: 'Explicit synthetic closure',
    },
    p = (await command(
      f.admin,
      'legacyTransfer.preview',
      input
    )) as LegacyEntitlementTransferPreview;
  assert.equal(p.totalMinutes, 480);
  assert.ok(p.years.some((y) => y.year === 2035));
  await command(f.admin, 'legacyTransfer.confirm', {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    manage(f.admin, 'entitlement.adjust', {
      personId: f.people[0].id,
      policyId: old.id,
      year: 2036,
      version: 0,
      mode: 'adjust',
      minutes: 480,
      reason: 'Bypass',
      idempotencyKey: randomUUID(),
    }),
    /permanently closed/
  );
  const { balancePlan, balanceSteps } =
    await import('../src/modules/hr/leave-management/balances');
  const { atomic } = await import('../src/core/db/atomic');
  const closedPlan = await balancePlan(f.admin, f.people[0].id, old, 2036);
  await assert.rejects(
    atomic((q) => balanceSteps(f.admin, closedPlan, q)),
    /permanently closed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveBalance)
        .where(
          and(
            eq(hrLeaveBalance.companyId, f.company.id),
            eq(hrLeaveBalance.year, 2036)
          )
        )
    ).length,
    0
  );
  const rev = (await command(f.employee, 'revocation.request', {
    requestId: r.id,
    version: 2,
    reason: 'Return old leave',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  await command(f.admin, 'revocation.review', {
    id: rev.id,
    version: 1,
    decision: 'approved',
    reason: 'Approved return',
    idempotencyKey: randomUUID(),
  });
  const [b] = await db()
    .select()
    .from(hrLeaveBalance)
    .where(
      and(
        eq(hrLeaveBalance.companyId, f.company.id),
        eq(hrLeaveBalance.year, 2035)
      )
    );
  assert.equal(b.usedMinutes, 0);
  assert.equal(
    b.grantedMinutes +
      b.accruedMinutes +
      b.adjustedMinutes -
      b.usedMinutes -
      b.reservedMinutes,
    0
  );
  assert.equal((await account(f)).items[0].grantedTicks, 960);
});

test('ED17 each affected annual cycle advances once for multi-lot funding transitions and a late refund preserves settled status', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2035-01-10T00:00:00Z'),
  });
  const f = await setup();
  await grant(f, { ticks: 240, expiresOn: '2035-12-31' });
  await grant(f, { ticks: 240, expiresOn: '2035-12-31' });
  const cycle = async () =>
    (
      await db().select().from(cycles).where(eq(cycles.companyId, f.company.id))
    )[0];
  assert.equal((await cycle()).version, 2);
  const first = await apply(f);
  assert.equal(
    (await cycle()).version,
    3,
    'two allocated lots bump one cycle once'
  );
  await leaveCommand(f.employee, 'cancel', { id: first.id, version: 1 });
  assert.equal((await cycle()).version, 4);
  const second = await apply(f, '2035-06-16');
  assert.equal((await cycle()).version, 5);
  await leaveCommand(f.admin, 'review', {
    id: second.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic final use',
  });
  assert.equal((await cycle()).version, 6);
  t.mock.timers.setTime(Date.parse('2036-01-01T00:00:00Z'));
  const accountId = (await account(f)).items[0].id;
  const m = (await command(f.admin, 'maintenance.preview', {
    accountId,
    settleYear: 2035,
  })) as EntitlementMaintenancePreview;
  assert.equal(m.canApply, true, JSON.stringify(m.blockers));
  await command(f.admin, 'maintenance.apply', {
    accountId,
    settleYear: 2035,
    fingerprint: m.fingerprint,
    reason: 'Synthetic settle used year',
    idempotencyKey: randomUUID(),
  });
  const settled = await cycle();
  assert.equal(settled.status, 'settled');
  assert.equal(settled.version, 7);
  const r = (await command(f.employee, 'revocation.request', {
    requestId: second.id,
    version: 2,
    reason: 'Synthetic late refund',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  await command(f.admin, 'revocation.review', {
    id: r.id,
    version: 1,
    decision: 'approved',
    reason: 'Keep original expiry',
    idempotencyKey: randomUUID(),
  });
  const refunded = await cycle();
  assert.equal(refunded.version, 8);
  assert.equal(refunded.status, 'settled');
  assert.equal(refunded.settledAt, settled.settledAt);
  assert.equal((await account(f)).items[0].expiredTicks, 480);
});

test('ED18 inactive employees cannot apply new automatic grants and missing earned periods still block annual settlement', async () => {
  const f = await setup({
    entitlementMode: 'monthly',
    funding: {
      ...definition.funding!,
      grantTicks: 10,
      grantStartOn: '2025-01-01',
      automaticExpiry: { kind: 'calendar_year_end' },
    },
  });
  await grant(f, {
    ticks: 100,
    validFrom: '2025-01-01',
    expiresOn: '2025-12-31',
  });
  await db().run(
    sql`insert into hr_employment(id,company_id,person_id,employer_name,status,start_on,end_on,created_at,updated_at) values(${randomUUID()},${f.company.id},${f.people[0].id},'Synthetic confirmed employment','ended','2025-01-01','2025-06-30',1,1)`
  );
  await coreCommand(f.admin, 'person.save', {
    id: f.people[0].id,
    version: 1,
    fullName: 'Synthetic inactive',
    status: 'inactive',
  });
  const p = (await command(f.admin, 'accrual.preview', {
    personId: f.people[0].id,
    policyId: f.policy.id,
  })) as EntitlementAccrualPreview;
  assert.equal(p.canApply, false);
  assert.equal(p.periods.length, 6);
  assert.equal(p.totalTicks, 60);
  assert.ok(p.blockers.some((b) => b.includes('Inactive')));
  await assert.rejects(
    command(f.admin, 'accrual.apply', {
      personId: f.people[0].id,
      policyId: f.policy.id,
      fingerprint: p.fingerprint,
      idempotencyKey: randomUUID(),
    }),
    /Inactive/
  );
  const accountId = (await account(f)).items[0].id;
  const m = (await command(f.admin, 'maintenance.preview', {
    accountId,
    settleYear: 2025,
  })) as EntitlementMaintenancePreview;
  assert.equal(m.canApply, false);
  assert.ok(m.blockers.some((b) => b.includes('Post all due')));
  await assert.rejects(
    command(f.admin, 'maintenance.apply', {
      accountId,
      settleYear: 2025,
      fingerprint: m.fingerprint,
      reason: 'Must not settle missing automatic periods',
      idempotencyKey: randomUUID(),
    }),
    /Post all due/
  );
  assert.equal(
    (await db().select().from(cycles).where(eq(cycles.accountId, accountId)))[0]
      .status,
    'open'
  );
});

test('ED19 a last-chunk automatic-period collision rolls back all bulk lots, grant events and the account version', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2018-02-01T00:00:00Z'),
  });
  const f = await setup({
    entitlementMode: 'monthly',
    funding: {
      ...definition.funding!,
      grantTicks: 1,
      grantStartOn: '2000-01-01',
    },
  });
  await grant(f, { ticks: 1, validFrom: '2000-01-01' });
  await db().run(
    sql`insert into hr_employment(id,company_id,person_id,employer_name,status,start_on,end_on,created_at,updated_at) values(${randomUUID()},${f.company.id},${f.people[0].id},'Synthetic historical employment','ended','2000-01-01','2018-01-31',1,1)`
  );
  const input = { personId: f.people[0].id, policyId: f.policy.id };
  const p = (await command(
    f.admin,
    'accrual.preview',
    input
  )) as EntitlementAccrualPreview;
  assert.equal(p.periods.length, 217);
  const [before] = await db()
    .select()
    .from(accounts)
    .where(eq(accounts.companyId, f.company.id));
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some(
        (s) =>
          typeof s?.toSQL === 'function' &&
          /^insert|^update/i.test(s.toSQL().sql)
      )
    ) {
      injected = true;
      // Deliberate late competing source marker: no hidden hook in production code.
      await q.insert(events).values({
        id: randomUUID(),
        companyId: f.company.id,
        accountId: before.id,
        eventKey: `automatic:${before.id}:${p.periods.at(-1)!.key}`,
        kind: 'automatic_period',
        description: 'Synthetic concurrent marker',
        reason: '',
        snapshotJson: JSON.stringify({ periodKey: p.periods.at(-1)!.key }),
        actorId: f.admin.userId,
        createdAt: Date.now(),
      });
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      command(f.admin, 'accrual.apply', {
        ...input,
        fingerprint: p.fingerprint,
        idempotencyKey: randomUUID(),
      })
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (await db().select().from(accounts).where(eq(accounts.id, before.id)))[0]
      .version,
    before.version
  );
  assert.equal(
    (await db().select().from(lots).where(eq(lots.accountId, before.id)))
      .length,
    1
  );
  assert.equal(
    (await db().select().from(events).where(eq(events.accountId, before.id)))
      .length,
    2,
    'only original manual grant and injected competing marker persist'
  );
});

test('ED20 exact and paginated M1 rows expose authorized revocation entry and minimal history for funded and legacy leave', async () => {
  const f = await setup();
  await grant(f);
  const leave = await apply(f);
  const mine = (id: string) =>
    getLeaveRequests(f.employee, { scope: 'mine', id });
  assert.equal((await mine(leave.id)).items[0].canRequestRevocation, false);
  await leaveCommand(f.admin, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Original approval',
  });
  assert.equal((await mine(leave.id)).items[0].canRequestRevocation, true);
  assert.equal(
    (await getLeaveRequests(f.admin, { scope: 'review', id: leave.id }))
      .items[0].canRequestRevocation,
    true
  );
  const pending = (await command(f.employee, 'revocation.request', {
    requestId: leave.id,
    version: 2,
    reason: 'Private request reason',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  for (const params of [
    { scope: 'mine', id: leave.id },
    { scope: 'mine', page: 1, pageSize: 1 },
  ]) {
    const row = (await getLeaveRequests(f.employee, params)).items[0];
    assert.equal(row.canRequestRevocation, false);
    assert.deepEqual(row.revocation, {
      id: pending.id,
      status: 'pending',
      canOpen: true,
    });
    assert.equal(JSON.stringify(row).includes('Private request reason'), false);
  }
  const ownRevocation = (await get(f.employee, {
    view: 'revocation',
    id: pending.id,
  })) as LeaveRevocation;
  assert.equal(ownRevocation.canReview, false);
  await command(f.admin, 'revocation.review', {
    id: pending.id,
    version: 1,
    decision: 'approved',
    reason: 'Approved whole cancellation',
    idempotencyKey: randomUUID(),
  });
  const cancelled = (await mine(leave.id)).items[0];
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.canRequestRevocation, false);
  assert.deepEqual(cancelled.revocation, {
    id: pending.id,
    status: 'approved',
    canOpen: true,
  });
  assert.equal(cancelled.reviewReason, 'Original approval');

  const legacy = await fixture(2);
  const original = await leaveCommand(legacy.employee, 'submit', {
    leaveType: 'other',
    startOn: '2035-06-16',
    endOn: '2035-06-16',
    reason: 'Synthetic legacy leave',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(legacy.admin, 'review', {
    id: original.id,
    version: 1,
    decision: 'approved',
    reason: 'Legacy original approval',
  });
  const legacyMine = () =>
    getLeaveRequests(legacy.employee, { scope: 'mine', id: original.id });
  assert.equal((await legacyMine()).items[0].canRequestRevocation, true);
  const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
  await db().insert(hrPayroll).values({
    id: randomUUID(),
    companyId: legacy.company.id,
    personId: legacy.people[0].id,
    period: '2035-06',
    grossCents: 1,
    status: 'approved',
    createdBy: legacy.admin.userId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  assert.equal(
    (await legacyMine()).items[0].canRequestRevocation,
    true,
    'payroll blocks approval rather than filing'
  );
  const request = (await command(legacy.employee, 'revocation.request', {
    requestId: original.id,
    version: 2,
    reason: 'Private legacy revocation reason',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  const foremanRow = (
    await getLeaveRequests(legacy.foreman, { scope: 'review', id: original.id })
  ).items[0];
  assert.ok(foremanRow, 'foreman can still read the authorized original leave');
  assert.equal(foremanRow.canRequestRevocation, false);
  assert.equal(
    foremanRow.revocation,
    undefined,
    'original review scope does not grant entitlement history'
  );
  await assert.rejects(
    get(legacy.foreman, { view: 'revocation', id: request.id }),
    /not found/i
  );
  const review = (await get(legacy.admin, {
    view: 'revocation',
    id: request.id,
  })) as LeaveRevocation;
  assert.equal(review.canReview, true);
  assert.ok(review.blockers.length);
  await command(legacy.admin, 'revocation.review', {
    id: request.id,
    version: 1,
    decision: 'rejected',
    reason: 'Keep original leave',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await legacyMine()).items[0].canRequestRevocation, true);
  assert.equal((await legacyMine()).items[0].revocation?.status, 'rejected');
  const again = (await command(legacy.employee, 'revocation.request', {
    requestId: original.id,
    version: 2,
    reason: 'New reason',
    idempotencyKey: randomUUID(),
  })) as EntitlementMutationResult;
  assert.deepEqual((await legacyMine()).items[0].revocation, {
    id: again.id,
    status: 'pending',
    canOpen: true,
  });
  await command(legacy.employee, 'revocation.cancel', {
    id: again.id,
    version: 1,
    reason: 'Withdraw request',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await legacyMine()).items[0].canRequestRevocation, true);
  assert.equal(
    (await getLeaveRequests(f.employee, { scope: 'mine', id: original.id }))
      .total,
    0,
    'cross-company IDs do not expose a summary'
  );
  await coreCommand(legacy.admin, 'member.save', {
    email: `${legacy.employee.userId}@roster-integration.example.test`,
    role: 'employee',
    personId: legacy.people[1].id,
    version: 1,
  });
  await assert.rejects(legacyMine(), /Membership changed/);
  const rebound = await getContext(legacy.employee.userId, legacy.company.id);
  assert.equal(
    (await getLeaveRequests(rebound, { scope: 'mine', id: original.id })).total,
    0
  );
});

test('ED21 a January refund into an unsettled year-end lot reaches that cycle carry instead of expiring', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2035-12-01T00:00:00Z'),
  });
  const f = await setup();
  await grant(f, { ticks: 480, expiresOn: '2035-12-31' });
  const pending = await apply(f, '2035-12-30');
  t.mock.timers.setTime(Date.parse('2036-01-03T00:00:00Z'));
  await leaveCommand(f.admin, 'review', {
    id: pending.id,
    version: 1,
    decision: 'rejected',
    reason: 'Synthetic January rejection',
  });
  const summary = (await account(f)).items[0];
  assert.equal(summary.expiredTicks, 0, 'year-end lot waits for its cycle');
  const m = (await command(f.admin, 'maintenance.preview', {
    accountId: summary.id,
    settleYear: 2035,
  })) as EntitlementMaintenancePreview;
  assert.equal(m.canApply, true, JSON.stringify(m.blockers));
  assert.equal(m.carryTicks, 240, '50% of the refunded 480 ticks is carried');
  assert.equal(m.expiryTicks, 240);
  await command(f.admin, 'maintenance.apply', {
    accountId: summary.id,
    settleYear: 2035,
    fingerprint: m.fingerprint,
    reason: 'Synthetic settle after January refund',
    idempotencyKey: randomUUID(),
  });
  const [cycle] = await db()
    .select()
    .from(cycles)
    .where(and(eq(cycles.companyId, f.company.id), eq(cycles.year, 2035)));
  assert.equal(cycle.eligibleTicks, 480);
  assert.equal(cycle.carriedTicks, 240);
  assert.equal(cycle.expiredTicks, 240);
});

test('ED22 annual settlement must run oldest due year first so no year is locked behind its carry destination', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2035-01-10T00:00:00Z'),
  });
  const f = await setup({
    funding: {
      ...definition.funding!,
      carry: { ...definition.funding!.carry, validMonths: 12 },
    },
  });
  await grant(f, { ticks: 480, expiresOn: '2035-12-31' });
  await grant(f, {
    ticks: 480,
    validFrom: '2036-01-01',
    expiresOn: '2036-12-31',
  });
  t.mock.timers.setTime(Date.parse('2038-01-05T00:00:00Z'));
  const accountId = (await account(f)).items[0].id;
  const settle = async (settleYear: number) => {
    const m = (await command(f.admin, 'maintenance.preview', {
      accountId,
      settleYear,
    })) as EntitlementMaintenancePreview;
    return {
      m,
      apply: () =>
        command(f.admin, 'maintenance.apply', {
          accountId,
          settleYear,
          fingerprint: m.fingerprint,
          reason: `Synthetic settle ${settleYear}`,
          idempotencyKey: randomUUID(),
        }),
    };
  };
  const later = await settle(2036);
  assert.equal(later.m.canApply, false);
  assert.ok(
    later.m.blockers.some((b) => b.includes('Settle entitlement year 2035')),
    JSON.stringify(later.m.blockers)
  );
  await assert.rejects(later.apply(), /Settle entitlement year 2035/);
  const earlier = await settle(2035);
  assert.equal(earlier.m.canApply, true, JSON.stringify(earlier.m.blockers));
  await earlier.apply();
  const next = await settle(2036);
  assert.equal(next.m.canApply, true, JSON.stringify(next.m.blockers));
  await next.apply();
  const statuses = (
    await db().select().from(cycles).where(eq(cycles.accountId, accountId))
  ).map((c: { year: number; status: string }) => [c.year, c.status]);
  assert.deepEqual(statuses.sort(), [
    [2035, 'settled'],
    [2036, 'settled'],
    [2037, 'open'],
  ]);
});
