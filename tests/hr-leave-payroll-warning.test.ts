import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';

const { fixture, db } = await import('./helpers/hr-roster-fixture');
const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
const { preview } = await import('../src/modules/hr/leave-management');

test('leave preview warns on own approved unpaid or paid payroll without revealing amounts or crossing companies', async () => {
  const f = await fixture(),
    other = await fixture();
  const input = {
    leaveType: 'annual',
    startOn: '2026-11-16',
    endOn: '2026-11-18',
    unit: 'day',
  };
  const addPayroll = async (owner: typeof f, status: string, paidCents = 0) => {
    const id = randomUUID();
    await db().insert(hrPayroll).values({
      id,
      companyId: owner.company.id,
      personId: owner.people[0]!.id,
      period: '2026-11',
      grossCents: 300000,
      paidCents,
      status,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      createdBy: owner.admin.userId,
    });
    return id;
  };
  await addPayroll(other, 'approved', 300000);
  await addPayroll(f, 'draft');
  const clear: any = await preview(f.employee, input);
  assert.equal(clear.payrollProtected, false);
  assert.equal(clear.canSubmit, true);
  const id = await addPayroll(f, 'approved');
  const unpaid: any = await preview(f.employee, input);
  assert.equal(unpaid.payrollProtected, true);
  assert.equal(unpaid.canSubmit, true);
  assert.ok(!JSON.stringify(unpaid).includes('300000'));
  await db()
    .update(hrPayroll)
    .set({ paidCents: 300000 })
    .where(eq(hrPayroll.id, id));
  const paid: any = await preview(f.employee, input);
  assert.equal(paid.payrollProtected, true);
  assert.equal(paid.canSubmit, true);
  assert.ok(!JSON.stringify(paid).includes('300000'));
  assert.equal(
    (
      await preview(f.employee, {
        ...input,
        startOn: '2026-12-16',
        endOn: '2026-12-18',
      })
    ).payrollProtected,
    false
  );
  await assert.rejects(
    () => preview({ ...f.employee, personId: other.people[0]!.id }, input),
    /Membership changed/
  );
});
