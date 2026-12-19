import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import {
  employmentAllowsAttendance,
  employmentAttendanceCondition,
} from '../attendance/employment';
import { HrError } from './context';

/** Gate new self-service leave on current company-local employment. Existing
 * requests remain readable and cancellable. People with no employment record
 * retain the legacy policy used by attendance; planned spells do not qualify. */
export async function prepareLeaveEmploymentGuard(
  ctx: HrContext,
  personId: string
) {
  const [company] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId))
    .limit(1);
  if (!company) throw new HrError('Company access denied', 403);
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: company.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  if (!(await employmentAllowsAttendance(ctx, personId, day)))
    throw new HrError('Employee employment is not active.', 403);
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: and(
      eq(hrCompany.timezone, company.timezone),
      employmentAttendanceCondition(ctx, personId, day)
    )!,
    message: 'Employee employment changed. Reload and try again.',
  });
}
