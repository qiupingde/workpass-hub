import { eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';

import { identityTrimCharacters } from './identity-normalization';

// The snapshot protects the JavaScript comparison against concurrent writes.
// SQLite's built-in upper() does not implement JavaScript Unicode casing.
export function personnelCodeSnapshot(companyId: string, excludedId: string) {
  return sql<string>`(select coalesce(json_group_array(json_array(id, personnel_code)), '[]') from (select id, personnel_code from hr_person where company_id = ${companyId} and id <> ${excludedId} and length(trim(personnel_code, ${identityTrimCharacters})) > 0 order by id))`;
}

export async function readPersonnelCodeSnapshot(
  companyId: string,
  excludedId: string
) {
  const [row] = await db()
    .select({ snapshot: personnelCodeSnapshot(companyId, excludedId) })
    .from(hrCompany)
    .where(eq(hrCompany.id, companyId));
  if (!row || typeof row.snapshot !== 'string')
    throw new Error('Company code snapshot unavailable');
  const entries: [string, string][] = JSON.parse(row.snapshot);
  return {
    snapshot: row.snapshot,
    codes: entries.map(([, value]) => value.trim().toUpperCase()),
  };
}
