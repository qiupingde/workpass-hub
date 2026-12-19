import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';

import { ClaimError } from './types';

/** Date and exact UTC second bounds of a local civil day, including DST. */
export function claimLocalDay(at: number, timezone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const day = (seconds: number) => {
    const parts = formatter.formatToParts(seconds * 1000);
    const value = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${value('year')}-${value('month')}-${value('day')}`;
  };
  const now = Math.floor(at / 1000),
    today = day(now);
  let lo = now - 172800,
    hi = now;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (day(mid) === today) hi = mid;
    else lo = mid;
  }
  const start = hi;
  lo = now;
  hi = now + 172800;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (day(mid) === today) lo = mid;
    else hi = mid;
  }
  return { today, start, end: hi };
}
/** Capture timezone and civil date; the atomic guard rejects configuration
 * changes or crossing the local day before the protected transaction commits. */
export async function claimTenantClock(companyId: string) {
  const [company] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, companyId))
    .limit(1);
  if (!company) throw new ClaimError('PERMISSION_DENIED', 403);
  let clock: ReturnType<typeof claimLocalDay>;
  try {
    clock = claimLocalDay(Date.now(), company.timezone);
  } catch {
    throw new ClaimError('TENANT_TIMEZONE_INVALID', 503);
  }
  const clockGuard = guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, companyId),
    require: and(
      eq(hrCompany.timezone, company.timezone),
      sql`unixepoch('now')>=${clock.start} and unixepoch('now')<${clock.end}`
    )!,
    message: 'CLAIM_TENANT_DATE_CHANGED',
  });
  return { ...clock, timezone: company.timezone, guard: clockGuard };
}
