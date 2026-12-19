import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';

import { HrError } from './context';

/** A civil day in a tenant's IANA time zone. Invalid zones must never fall back. */
export function paymentLocalDate(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value;
  const year = value('year'),
    month = value('month'),
    day = value('day');
  if (!year || !month || !day) throw new RangeError('Invalid business date');
  return `${year}-${month}-${day}`;
}

/** Capture the zone for the preflight and require it to remain unchanged at write. */
export async function paymentTenantClock(companyId: string) {
  const [company] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, companyId))
    .limit(1);
  if (!company) throw new HrError('Company not found.', 404);
  let day: string;
  try {
    day = paymentLocalDate(new Date(), company.timezone);
  } catch {
    throw new HrError(
      'Company time zone is invalid. Contact an administrator.',
      503
    );
  }
  return {
    day,
    guard: guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, companyId),
      require: and(eq(hrCompany.timezone, company.timezone))!,
      message: 'Company time zone changed. Refresh and try again.',
    }),
  };
}
