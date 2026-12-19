import { randomUUID } from 'node:crypto';

import type { quantityFixture } from './hr-work-quantities-fixture';

type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
/** Synthetic DB rows, used to verify the advisory boundary; no real personnel or claims. */
export async function seedPendingPayrollSources(f: Fixture, foreign: Fixture) {
  const { hrLeaveRequest } =
    await import('../../src/config/db/hr-leave-schema');
  const { claimRequest } = await import('../../src/config/db/hr-claim-schema');
  const addLeave = async (
    fixture: Fixture,
    personId: string,
    startOn: string,
    endOn: string,
    status = 'pending'
  ) => {
    const id = randomUUID();
    await f.db().insert(hrLeaveRequest).values({
      id,
      companyId: fixture.company.id,
      personId,
      userId: fixture.ids.worker!,
      leaveType: 'other',
      startOn,
      endOn,
      reason: 'Synthetic private leave',
      status,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return id;
  };
  const addClaim = async (
    fixture: Fixture,
    personId: string,
    month: string,
    status = 'submitted'
  ) => {
    const id = randomUUID();
    await f.db().insert(claimRequest).values({
      id,
      companyId: fixture.company.id,
      personId,
      applicantUserId: fixture.ids.worker!,
      createdBy: fixture.ids.worker!,
      policyId: 'synthetic-policy',
      category: 'synthetic',
      version: 1,
      status,
      draftJson: '{}',
      amountCents: 123,
      currency: 'SGD',
      bucketMonth: month,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return id;
  };
  const leave = await addLeave(f, f.person.id, '2030-03-14', '2030-03-16');
  await addLeave(f, f.person.id, '2030-04-01', '2030-04-01');
  await addLeave(f, f.person.id, '2030-03-15', '2030-03-15', 'cancelled');
  await addLeave(f, f.other.id, '2030-03-15', '2030-03-15');
  await addLeave(foreign, foreign.person.id, '2030-03-15', '2030-03-15');
  const claim = await addClaim(f, f.person.id, '2030-03');
  await addClaim(f, f.person.id, '2030-04');
  await addClaim(f, f.person.id, '2030-03', 'approved');
  await addClaim(f, f.other.id, '2030-03');
  await addClaim(foreign, foreign.person.id, '2030-03');
  return { leave, claim };
}
