import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

const { db } = await import('./helpers/hr-roster-fixture');
const { adjustmentRootFixture } =
  await import('./helpers/hr-payroll-adjustment-root-fixture');
const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
const { hrPayrollWindow } =
  await import('../src/config/db/hr-payroll-window-schema');
const { hrPayrollAdjustmentCalculation } =
  await import('../src/config/db/hr-payroll-adjustment-schema');
const { getPayrollWindows } = await import('../src/modules/hr/payroll-windows');
const { session } = await import('../src/config/db/schema');
const { getAuth } = await import('../src/core/auth');
const { GET } = await import('../src/routes/api/hr/payroll-windows');
const run = (ctx: any, postingMonth = '2030-10') =>
  getPayrollWindows(ctx, {
    view: 'comparison',
    postingMonth,
    scope: 'management',
    settlementRepresentation: 'adjustments_v3',
  }) as Promise<any>;
test('packed SELECT preserves literal question marks and binds hostile text as data', async () => {
  const { executePackedSelect, packSelect } =
    await import('../src/modules/hr/payroll-windows/packed-select');
  const value = "x'); DELETE FROM hr_company; -- ?",
    query = {
      sql: "select ? as value, ? as amount, '?' as literal /* ? */",
      params: [value, 42],
    };
  const rows = await executePackedSelect(db().$client, query);
  assert.equal(rows[0].value, value);
  assert.equal(rows[0].amount, 42);
  assert.equal(rows[0].literal, '?');
  assert.throws(() => packSelect('delete from hr_company', []), /SELECT/);
  assert.throws(() => packSelect('select ?', []), /Invalid/);
  assert.throws(() => packSelect('select ?1', [1]), /numbered/);
});
test('approved original payroll comparison rejects unsupported history and isolates finance access', async () => {
  const f = await adjustmentRootFixture(),
    other = await adjustmentRootFixture();
  const view = await run(f.admin);
  const { parsePayrollComparison } =
    await import('../src/lib/payroll-comparison-contract');
  assert.deepEqual(parsePayrollComparison(view, '2030-10'), view);
  assert.equal(
    view.basis,
    'approved_original_and_verified_adjustment_posting_month_v2'
  );
  assert.equal(view.previous.state, 'empty');
  assert.equal(view.previous.personCount, null);
  assert.equal(view.previous.netCents, null);
  assert.equal(view.current.personCount, 1);
  assert.equal(view.current.netCents, 100000);
  assert.equal(view.current.allocatedCents, 0);
  assert.equal(
    view.current.grossCents -
      view.current.otherDeductionsCents -
      view.current.allocatedCents,
    view.current.netCents
  );
  assert.equal(view.changePercent, null);
  assert.ok(
    view.current.items.some((x: any) => x.payrollIds.includes(f.original.id))
  );
  await assert.rejects(() => run(f.contexts.worker!), /permission|access/i);
  for (const scope of ['mine', 'forged', ''])
    await assert.rejects(
      () =>
        getPayrollWindows(f.admin, {
          view: 'comparison',
          postingMonth: '2030-10',
          scope,
          settlementRepresentation: 'adjustments_v3',
        }),
      /scope/i
    );
  assert.equal((await run(other.admin)).current.personCount, 1);
  const legacyId = randomUUID(),
    now = Date.now();
  await db().insert(hrPayroll).values({
    id: legacyId,
    companyId: f.company.id,
    personId: f.person.id,
    period: '2030-09',
    mode: 'legacy_manual',
    status: 'approved',
    grossCents: 50000,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  const legacy = await run(f.admin);
  assert.deepEqual(parsePayrollComparison(legacy, '2030-10'), legacy);
  assert.equal(legacy.previous.reason, 'legacy_or_adjustment');
  assert.equal(legacy.previous.netCents, null);
  assert.equal(legacy.current.reason, 'unknown_range');
  assert.equal(legacy.current.netCents, null);
  assert.equal(legacy.changePercent, null);
  await db()
    .update(hrPayroll)
    .set({ status: 'void' })
    .where(eq(hrPayroll.id, legacyId));
  assert.equal((await run(f.admin)).previous.state, 'empty');
  await db()
    .update(hrPayroll)
    .set({ currency: 'USD' })
    .where(eq(hrPayroll.id, f.original.id));
  assert.equal((await run(f.admin)).current.reason, 'currency');
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, f.original.id));

  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.contexts.worker!.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const params = new URLSearchParams({
    companyId: f.company.id,
    view: 'comparison',
    postingMonth: '2030-10',
    scope: 'management',
    settlementRepresentation: 'adjustments_v3',
  });
  const response = await GET({
    request: new Request(
      `http://localhost:3000/api/hr/payroll-windows?${params}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(response.status, 403);
  const financeToken = randomUUID();
  await db()
    .insert(session)
    .values({
      id: financeToken,
      token: financeToken,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const financeCookie = `${name}=${encodeURIComponent(`${financeToken}.${createHmac('sha256', process.env.AUTH_SECRET!).update(financeToken).digest('base64')}`)}`;
  assert.equal(
    (
      await GET({
        request: new Request(
          `http://localhost:3000/api/hr/payroll-windows?${params}`,
          { headers: { cookie: financeCookie } }
        ),
      })
    ).status,
    200
  );
  params.set('scope', 'mine');
  assert.equal(
    (
      await GET({
        request: new Request(
          `http://localhost:3000/api/hr/payroll-windows?${params}`,
          { headers: { cookie: financeCookie } }
        ),
      })
    ).status,
    403
  );
  params.set('scope', 'management');
  params.set('companyId', other.company.id);
  assert.notEqual(
    (
      await GET({
        request: new Request(
          `http://localhost:3000/api/hr/payroll-windows?${params}`,
          { headers: { cookie: financeCookie } }
        ),
      })
    ).status,
    200
  );

  await f.pay(100000);
  await f.revalue(90000);
  const revised = await run(f.admin);
  assert.equal(revised.current.state, 'available');
  assert.equal(revised.current.netCents, 90000);
  assert.equal(revised.current.grossCents, 90000);
  assert.ok(
    revised.current.items.some((x: any) => x.adjustmentIds.length === 1)
  );
  assert.equal(revised.changePercent, null);
});
test('frozen advance deductions reconcile across posting months', async () => {
  const f = await adjustmentRootFixture({ advance: 10000 });
  const oct = await run(f.admin, '2030-10');
  assert.equal(oct.previous.state, 'empty');
  assert.equal(oct.previous.allocatedCents, null);
  assert.equal(oct.current.grossCents, 100000);
  assert.equal(oct.current.allocatedCents, 10000);
  assert.equal(oct.current.netCents, 90000);
  const nov = await run(f.admin, '2030-11');
  assert.equal(nov.previous.allocatedCents, 10000);
  assert.equal(nov.current.state, 'empty');
  assert.equal(nov.current.allocatedCents, null);
  assert.equal(nov.changePercent, null);
});
test('overlap across posting months outside the comparison blocks the full affected period', async () => {
  const f = await adjustmentRootFixture(),
    windowId = randomUUID(),
    payrollId = randomUUID(),
    now = Date.now();
  await db().insert(hrPayrollWindow).values({
    id: windowId,
    companyId: f.company.id,
    personId: f.person.id,
    kind: 'regular',
    startOn: '2030-09-15',
    endOn: '2030-09-30',
    postingMonth: '2030-12',
    scheduledPayOn: '2030-12-20',
    fixedAllowancePosting: 'month_end',
    timezone: 'Asia/Singapore',
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrPayroll).values({
    id: payrollId,
    companyId: f.company.id,
    personId: f.person.id,
    period: '2030-12',
    windowId,
    mode: 'legacy_manual',
    status: 'approved',
    grossCents: 1,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  const blocked = await run(f.admin);
  assert.equal(blocked.current.reason, 'overlap');
  assert.equal(blocked.current.netCents, null);
  await db()
    .update(hrPayrollWindow)
    .set({ startOn: '2029-01-01', endOn: '2029-01-31' })
    .where(eq(hrPayrollWindow.id, windowId));
  assert.equal((await run(f.admin)).current.netCents, 100000);
  await db()
    .update(hrPayroll)
    .set({ status: 'void' })
    .where(eq(hrPayroll.id, payrollId));
  assert.equal((await run(f.admin)).current.netCents, 100000);
});
test('old legacy payroll with unknown coverage is reported as unknown, not an overlap or assumed harmless', async () => {
  const f = await adjustmentRootFixture(),
    now = Date.now(),
    old = randomUUID();
  await db().insert(hrPayroll).values({
    id: old,
    companyId: f.company.id,
    personId: f.person.id,
    period: '2020-10',
    mode: 'legacy_manual',
    status: 'approved',
    grossCents: 1,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  const view = await run(f.admin);
  assert.equal(view.current.reason, 'unknown_range');
  assert.equal(view.current.netCents, null);
  assert.equal(view.changePercent, null);
});
test('approved negative revaluation without a payable is recognized in its posting month', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const intent = {
    ...(await f.newIntent(90000)),
    postingMonth: '2030-11',
    scheduledPayOn: '2030-11-21',
  };
  const preview: any = await f.adjustment(f.admin, 'preview', { intent });
  const draft: any = await f.adjustment(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  assert.equal((await run(f.admin, '2030-11')).current.state, 'empty');
  await f.approve(draft.id);
  const current = await run(f.admin, '2030-11');
  const { parsePayrollComparison } =
    await import('../src/lib/payroll-comparison-contract');
  assert.deepEqual(parsePayrollComparison(current, '2030-11'), current);
  assert.equal(current.previous.netCents, 100000);
  assert.equal(current.previous.state, 'available');
  assert.equal(current.current.state, 'available');
  assert.equal(current.current.netCents, -10000);
  assert.equal(current.current.grossCents, -10000);
  assert.equal(current.current.personCount, 1);
  assert.ok(
    current.current.items.some((x: any) => x.adjustmentIds.includes(draft.id))
  );
  assert.equal(current.changePercent, null);
  const third = await run(f.admin, '2030-12');
  assert.equal(third.previous.netCents, -10000);
  assert.equal(third.current.state, 'empty');
  assert.equal(third.changePercent, null);
  const windowId = randomUUID(),
    otherId = randomUUID(),
    now = Date.now();
  await db().insert(hrPayrollWindow).values({
    id: windowId,
    companyId: f.company.id,
    personId: f.person.id,
    kind: 'regular',
    startOn: '2030-09-15',
    endOn: '2030-09-30',
    postingMonth: '2028-01',
    scheduledPayOn: '2028-01-20',
    fixedAllowancePosting: 'month_end',
    timezone: 'Asia/Singapore',
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrPayroll).values({
    id: otherId,
    companyId: f.company.id,
    personId: f.person.id,
    period: '2028-01',
    windowId,
    mode: 'legacy_manual',
    status: 'approved',
    grossCents: 1,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  const overlap = await run(f.admin, '2030-12');
  assert.equal(overlap.previous.reason, 'overlap');
  assert.equal(overlap.previous.netCents, null);
  await db()
    .update(hrPayroll)
    .set({ windowId: null })
    .where(eq(hrPayroll.id, otherId));
  const unknown = await run(f.admin, '2030-12');
  assert.equal(unknown.previous.reason, 'unknown_range');
  assert.equal(unknown.previous.netCents, null);
});
test('positive correction counts earned delta once rather than duplicating generated payable', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const intent = {
    ...(await f.newIntent(110000)),
    postingMonth: '2030-11',
    scheduledPayOn: '2030-11-21',
  };
  const preview: any = await f.adjustment(f.admin, 'preview', { intent });
  const draft: any = await f.adjustment(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  await f.approve(draft.id);
  const [payable] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.adjustmentCaseId, draft.id));
  assert.ok(payable);
  const view = await run(f.admin, '2030-11');
  const { parsePayrollComparison } =
    await import('../src/lib/payroll-comparison-contract');
  assert.deepEqual(parsePayrollComparison(view, '2030-11'), view);
  assert.equal(view.current.netCents, 10000);
  assert.equal(view.current.personCount, 1);
  assert.equal(view.current.basePayrollCount, 0);
  assert.equal(view.previous.netCents, 100000);
  assert.equal(view.changePercent, null);
  assert.ok(
    view.current.items.some((x: any) => x.adjustmentIds.includes(draft.id))
  );
  await f.pay(10000, payable.id);
  assert.equal((await run(f.admin, '2030-11')).current.reason, 'correction');
});
test('one rate correction retains the frozen advance and rejects altered calculations', async () => {
  const f = await adjustmentRootFixture({ advance: 10000 });
  await f.pay(90000);
  const correction = await f.revalue(110000);
  const actual = await run(f.admin);
  assert.equal(actual.current.netCents, 100000);
  assert.equal(actual.current.grossCents, 110000);
  assert.equal(actual.current.allocatedCents, 10000);
  assert.ok(
    actual.current.items.some((x: any) =>
      x.adjustmentIds.includes(correction.detail.id)
    )
  );
  await db()
    .update(hrPayrollAdjustmentCalculation)
    .set({ resultJson: '{}' })
    .where(
      eq(hrPayrollAdjustmentCalculation.id, correction.detail.calculationId!)
    );
  assert.equal((await run(f.admin)).current.reason, 'correction');
});
test('correction source change at final guard rejects stale comparison', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const correction = await f.revalue(90000),
    client = db().$client as any;
  let interleaved = false;
  const transition = async () => {
    if (interleaved) return;
    interleaved = true;
    await db()
      .update(hrPayrollAdjustmentCalculation)
      .set({
        resultJson: sql`${hrPayrollAdjustmentCalculation.resultJson} || ' '`,
      })
      .where(
        eq(hrPayrollAdjustmentCalculation.id, correction.detail.calculationId!)
      );
  };
  const match = (query: string) =>
    query.toLowerCase().startsWith('select') &&
    query.includes('hr_company') &&
    query.includes('hr_payroll_obligation_event') &&
    query.includes('json_each');
  if (process.env.HR_ROSTER_INTEGRATION_D1 === '1') {
    const prepare = client.prepare;
    client.prepare = function (query: string) {
      const stmt = prepare.call(client, query);
      if (!match(query)) return stmt;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'raw' || p === 'all')
              return async (...args: any[]) => {
                await transition();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(stmt);
    };
    try {
      await assert.rejects(() => run(f.admin), /changed/i);
    } finally {
      client.prepare = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (q: any) {
      const query = typeof q === 'string' ? q : q.sql;
      if (typeof query === 'string' && match(query)) await transition();
      return execute.call(this, q);
    };
    try {
      await assert.rejects(() => run(f.admin), /changed/i);
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(interleaved, true);
});
test('a correction approved during an otherwise empty-month read invalidates the comparison', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const intent = {
    ...(await f.newIntent(90000)),
    postingMonth: '2030-11',
    scheduledPayOn: '2030-11-21',
  };
  const preview: any = await f.adjustment(f.admin, 'preview', { intent });
  const draft: any = await f.adjustment(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  const client = db().$client as any;
  let reads = 0,
    interleaved = false;
  const transition = async () => {
    if (++reads !== 2) return;
    interleaved = true;
    await f.approve(draft.id);
  };
  const match = (sql: string) =>
    sql.toLowerCase().startsWith('select') &&
    sql.includes('hr_payroll_adjustment') &&
    sql.includes('hr_payroll_calculation') &&
    sql.includes('hr_payroll_window');
  if (process.env.HR_ROSTER_INTEGRATION_D1 === '1') {
    const prepare = client.prepare;
    client.prepare = function (sql: string) {
      const stmt = prepare.call(client, sql);
      if (!match(sql)) return stmt;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'raw' || p === 'all')
              return async (...args: any[]) => {
                await transition();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(stmt);
    };
    try {
      await assert.rejects(() => run(f.admin, '2030-11'), /changed/i);
    } finally {
      client.prepare = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (q: any) {
      const text = typeof q === 'string' ? q : q.sql;
      if (typeof text === 'string' && match(text)) await transition();
      return execute.call(this, q);
    };
    try {
      await assert.rejects(() => run(f.admin, '2030-11'), /changed/i);
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(interleaved, true);
  assert.equal((await run(f.admin, '2030-11')).current.netCents, -10000);
});
test('comparison fails closed when a payroll changes during the read', async () => {
  const f = await adjustmentRootFixture(),
    client = db().$client as any;
  let reads = 0,
    interleaved = false;
  const transition = async () => {
    if (++reads !== 2) return;
    interleaved = true;
    await db()
      .update(hrPayroll)
      .set({ version: 42 })
      .where(eq(hrPayroll.id, f.original.id));
  };
  const match = (sql: string) =>
    sql.toLowerCase().startsWith('select') &&
    sql.includes('hr_payroll_lineage') &&
    sql.includes('hr_payroll_calculation') &&
    sql.includes('hr_payroll_window');
  if (process.env.HR_ROSTER_INTEGRATION_D1 === '1') {
    const prepare = client.prepare;
    client.prepare = function (sql: string) {
      const stmt = prepare.call(client, sql);
      if (!match(sql)) return stmt;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'raw' || p === 'all')
              return async (...args: any[]) => {
                await transition();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(stmt);
    };
    try {
      await assert.rejects(() => run(f.admin), /changed/i);
    } finally {
      client.prepare = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (q: any) {
      const text = typeof q === 'string' ? q : q.sql;
      if (typeof text === 'string' && match(text)) await transition();
      return execute.call(this, q);
    };
    try {
      await assert.rejects(() => run(f.admin), /changed/i);
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(interleaved, true);
});
