import { createFileRoute } from '@tanstack/react-router';
import { canCreateCompany } from '@/server/hr/company-provisioning';
import { authenticatedUser, errorResponse } from '@/server/hr/http';
import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import {
  day,
  getCompanies,
  getContext,
  getWorkspace,
  HrError,
  listPeople,
  listTimesheets,
  requirePerson,
  workspaceTimesheetLimit,
} from '@/modules/hr/core';
import { getOperations } from '@/modules/hr/operations';
import {
  assertAdvanceCashRepresentation,
  compatibleAdvanceCashRows,
} from '@/modules/hr/operations/advance-cash-representation';
import { respData } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const companies = await getCompanies(user.id);
    const companyId =
      new URL(request.url).searchParams.get('companyId') || companies[0]?.id;
    if (!companyId)
      return respData(
        {
          canCreateCompany: await canCreateCompany(user.id),
          companies: [],
          company: null,
          membership: null,
          permissions: [],
          members: [],
          people: [],
          tags: [],
          personTags: [],
          auditLogs: [],
          applications: [],
          tasks: [],
          sites: [],
          assignments: [],
          employments: [],
          records: [],
          documents: [],
          timesheets: [],
          advances: [],
          payrolls: [],
          allocations: [],
          payments: [],
          timeline: [],
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    const ctx = await getContext(user.id, companyId);
    const search = new URL(request.url).searchParams;
    const list = search.get('list');
    if (list) {
      if (list !== 'people' && list !== 'timesheets')
        throw new HrError('Unsupported list.', 400);
      const query = Object.fromEntries(search);
      return respData(
        list === 'people'
          ? await listPeople(ctx, query)
          : await listTimesheets(ctx, query),
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const payrollRepresentation = search.get('payrollRepresentation');
    const settlementRepresentation = search.get('settlementRepresentation');
    const advanceCashRepresentation = search.get('advanceCashRepresentation');
    assertAdvanceCashRepresentation(advanceCashRepresentation, false);
    if (
      settlementRepresentation &&
      settlementRepresentation !== 'adjustments_v3'
    )
      throw new HrError('Unsupported settlement representation.', 400);
    if (payrollRepresentation && payrollRepresentation !== 'windows_v2')
      throw new HrError('Unsupported payroll representation.', 400);
    const rosterDate = search.has('rosterDate')
      ? day.parse(search.get('rosterDate'))
      : undefined;
    const section = search.get('section') || 'all',
      personId = search.get('personId') || undefined;
    if (personId) await requirePerson(ctx, personId);
    const loadAll = section === 'all',
      loadTime = loadAll || section === 'time' || ctx.role === 'foreman';
    const [pending] =
      ctx.permissions.includes('time.read') && ctx.role !== 'foreman'
        ? await db()
            .select({ count: sql<number>`count(*)` })
            .from(hrTimesheet)
            .where(
              and(
                eq(hrTimesheet.companyId, ctx.companyId),
                eq(hrTimesheet.status, 'submitted')
              )
            )
        : [{ count: 0 }];
    const [core, operations] = await Promise.all([
      getWorkspace(ctx, {
        timeline:
          loadAll || section === 'timeline'
            ? 'all'
            : section === 'overview'
              ? 'recent'
              : 'none',
        audit: loadAll || section === 'audit',
        personId,
        rosterDate,
      }),
      getOperations(ctx, {
        time: loadTime,
        timesheetLimit: workspaceTimesheetLimit(ctx),
        finance: loadAll || section === 'finance',
        ...(settlementRepresentation === 'adjustments_v3'
          ? { settlementRepresentation: 'adjustments_v3' as const }
          : {}),
        personId,
        ...(payrollRepresentation === 'windows_v2'
          ? { payrollRepresentation: 'windows_v2' as const }
          : {}),
      }),
    ]);
    const compatibleOperations = {
      ...operations,
      advances: compatibleAdvanceCashRows(
        operations.advances,
        advanceCashRepresentation
      ),
    };
    return respData(
      {
        ...core,
        ...compatibleOperations,
        companies,
        canCreateCompany: await canCreateCompany(user.id),
        summary: { pendingTimesheets: Number(pending.count) },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/workspace')({
  server: { handlers: { GET } },
});
