import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const { fixture, db, getContext } = await import('./helpers/hr-roster-fixture');
const { hrTenantRolePolicy } =
  await import('../src/config/db/hr-tenant-templates-schema');
const { configuration } =
  await import('../src/modules/hr/leave-management/configuration');
const { prepareLeaveSource } =
  await import('../src/modules/hr/payroll-adjustments/leave-source');

test('leave configuration reflects payroll correction permissions per company and rechecks revocation', async () => {
  const one = await fixture(),
    other = await fixture();
  assert.equal(
    (await configuration(one.admin)).canPreparePayrollCorrection,
    true
  );
  assert.equal(
    (await configuration(one.finance)).canPreparePayrollCorrection,
    true
  );
  assert.equal(
    (await configuration(one.foreman)).canPreparePayrollCorrection,
    false
  );
  assert.equal(
    (await configuration(one.employee)).canPreparePayrollCorrection,
    false
  );
  await assert.rejects(
    prepareLeaveSource(one.foreman, {
      kind: 'late_leave',
      requestId: randomUUID(),
    }),
    (error: any) => error.status === 403
  );
  const now = Date.now();
  await db().insert(hrTenantRolePolicy).values({
    id: randomUUID(),
    companyId: one.company.id,
    role: 'finance',
    permissionsJson: '[]',
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  await assert.rejects(configuration(one.finance));
  const revoked = await getContext(one.finance.userId, one.company.id);
  assert.equal(
    (await configuration(revoked)).canPreparePayrollCorrection,
    false
  );
  await assert.rejects(
    prepareLeaveSource(revoked, {
      kind: 'late_leave',
      requestId: randomUUID(),
    }),
    (error: any) => error.status === 403
  );
  assert.equal(
    (await configuration(other.finance)).canPreparePayrollCorrection,
    true
  );
  await assert.rejects(getContext(one.finance.userId, other.company.id));
});
