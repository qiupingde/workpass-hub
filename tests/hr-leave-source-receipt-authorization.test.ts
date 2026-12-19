import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';

const { fixture, db, getContext } = await import('./helpers/hr-roster-fixture');
const { hrTenantRolePolicy } =
  await import('../src/config/db/hr-tenant-templates-schema');
const { persist, previous } =
  await import('../src/modules/hr/payroll-adjustments/persistence');
const { getPayrollAdjustments } =
  await import('../src/modules/hr/payroll-adjustments');
const { ROLE_PERMISSIONS } = await import('../src/config/hr/permissions');
test('source disclosure receipts require current payroll and finance permission', async () => {
  const f = await fixture(),
    other = await fixture(),
    policyId = randomUUID(),
    now = Date.now();
  await db()
    .insert(hrTenantRolePolicy)
    .values({
      id: policyId,
      companyId: f.company.id,
      role: 'finance',
      permissionsJson: JSON.stringify([
        'payroll.write',
        'payroll.approve',
        'finance.read',
      ]),
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  const finance = await getContext(f.finance.userId, f.company.id);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/payroll-adjustments');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: finance.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const http = (companyId: string, idempotencyKey: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/payroll-adjustments?${new URLSearchParams({ companyId, view: 'receipt', idempotencyKey })}`,
        { headers: { cookie } }
      ),
    });
  const records = [];
  for (const action of [
    'leaveSource.publication.publish',
    'leaveSource.publication.withdraw',
    'leaveSource.month.propose',
    'leaveSource.month.approve',
    'leaveSource.month.cancel',
    'leaveSource.monthRevocation.propose',
    'leaveSource.monthRevocation.approve',
    'leaveSource.monthRevocation.cancel',
  ]) {
    const data = {
      reason: 'Synthetic disclosure receipt',
      idempotencyKey: randomUUID(),
    };
    const result = {
      entity: 'publication' as const,
      id: randomUUID(),
      caseId: randomUUID(),
      version: 1,
    };
    await persist(finance, action, data, result, f.people[0]!.id, () => []);
    assert.deepEqual(await previous(finance, action, data), result);
    assert.deepEqual(
      await getPayrollAdjustments(finance, {
        view: 'receipt',
        idempotencyKey: data.idempotencyKey,
      }),
      result
    );
    assert.equal((await http(f.company.id, data.idempotencyKey)).status, 200);
    assert.notEqual(
      (await http(other.company.id, data.idempotencyKey)).status,
      200
    );
    await assert.rejects(
      () =>
        getPayrollAdjustments(f.admin, {
          view: 'receipt',
          idempotencyKey: data.idempotencyKey,
        }),
      /not found/i
    );
    await assert.rejects(
      () =>
        getPayrollAdjustments(other.admin, {
          view: 'receipt',
          idempotencyKey: data.idempotencyKey,
        }),
      /not found/i
    );
    records.push({ action, data });
  }
  await db()
    .update(hrTenantRolePolicy)
    .set({
      permissionsJson: JSON.stringify(['payroll.write', 'payroll.approve']),
      version: 2,
      updatedAt: Date.now(),
    })
    .where(eq(hrTenantRolePolicy.id, policyId));
  // finance.read is currently locked by the role template. Narrow the baseline
  // only in this isolated process to model a future independently revocable grant.
  const original = ROLE_PERMISSIONS.finance;
  ROLE_PERMISSIONS.finance = original.filter((p) => p !== 'finance.read');
  try {
    const revoked = await getContext(f.finance.userId, f.company.id);
    assert.ok(revoked.permissions.includes('payroll.write'));
    assert.ok(!revoked.permissions.includes('finance.read'));
    for (const { action, data } of records) {
      await assert.rejects(
        () =>
          getPayrollAdjustments(finance, {
            view: 'receipt',
            idempotencyKey: data.idempotencyKey,
          }),
        /changed|permission|access/i
      );
      await assert.rejects(
        () =>
          getPayrollAdjustments(revoked, {
            view: 'receipt',
            idempotencyKey: data.idempotencyKey,
          }),
        /permission|access/i
      );
      await assert.rejects(
        () => previous(revoked, action, data),
        /permission|access/i
      );
      assert.equal((await http(f.company.id, data.idempotencyKey)).status, 403);
    }
  } finally {
    ROLE_PERMISSIONS.finance = original;
  }
});
