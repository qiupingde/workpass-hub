import { createFileRoute } from '@tanstack/react-router';
import { errorResponse } from '@/server/hr/http';
import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { getTenantRequestBinding } from '@/core/tenant-domains/scope';
import { hrCompany, hrCompanyLogin } from '@/config/db/hr-core-schema';
import { respData } from '@/lib/resp';

/** Only the already validated request binding may disclose a login company.
 * The response intentionally contains no service address or tenant redirect URL.
 */
export async function GET({ request }: { request: Request }) {
  try {
    const binding = getTenantRequestBinding();
    let company: { id: string; name: string; publicCode: string } | null = null;
    if (binding?.companyId) {
      [company] = await db()
        .select({
          id: hrCompany.id,
          name: hrCompany.name,
          publicCode: hrCompanyLogin.publicCode,
        })
        .from(hrCompany)
        .innerJoin(hrCompanyLogin, eq(hrCompanyLogin.companyId, hrCompany.id))
        .where(
          and(
            eq(hrCompany.id, binding.companyId),
            eq(hrCompanyLogin.enabled, true)
          )
        )
        .limit(1);
    }
    return respData(
      { bound: !!binding?.companyId, company: company ?? null },
      { headers: { 'Cache-Control': 'private, no-store', Vary: 'Host' } }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

export const Route = createFileRoute('/api/hr/login-domain')({
  server: { handlers: { GET } },
});
