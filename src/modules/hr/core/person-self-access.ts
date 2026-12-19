import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import {
  hrCompany,
  hrPerson,
  hrPersonSelfAccess,
} from '@/config/db/hr-core-schema';

export type PersonSelfAccess = typeof hrPersonSelfAccess.$inferSelect;

/** An absent policy means a newly created person has default access. */
export async function readPersonSelfAccess(
  companyId: string,
  personId: string
) {
  const [policy] = await db()
    .select()
    .from(hrPersonSelfAccess)
    .where(
      and(
        eq(hrPersonSelfAccess.companyId, companyId),
        eq(hrPersonSelfAccess.personId, personId)
      )
    );
  return policy ?? null;
}

/** Recheck both the person and the captured policy in the same atomic write. */
export function personSelfAccessGuard(
  companyId: string,
  personId: string,
  policy: PersonSelfAccess | null
) {
  const expected = policy
    ? sql`exists (select 1 from ${hrPersonSelfAccess} where ${hrPersonSelfAccess.companyId}=${companyId} and ${hrPersonSelfAccess.personId}=${personId} and ${hrPersonSelfAccess.version}=${policy.version} and ${hrPersonSelfAccess.payslipEnabled}=${policy.payslipEnabled ? 1 : 0})`
    : sql`not exists (select 1 from ${hrPersonSelfAccess} where ${hrPersonSelfAccess.companyId}=${companyId} and ${hrPersonSelfAccess.personId}=${personId})`;
  return guard({
    table: hrCompany,
    // Keep this distinct from permissionGuard so a policy race is not
    // reported as an administrator membership change on SQLite/D1.
    column: 'name',
    where: eq(hrCompany.id, companyId),
    require: and(
      sql`exists (select 1 from ${hrPerson} where ${hrPerson.companyId}=${companyId} and ${hrPerson.id}=${personId})`,
      expected
    )!,
    message: 'Record changed. Reload before saving.',
  });
}
