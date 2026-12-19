import { and, count, desc, eq, inArray, or, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany, hrMembership } from '@/config/db/hr-core-schema';
import { user } from '@/config/db/schema';
import { provisionCompany } from '@/modules/hr/core/staff-accounts';
import { respData, respErr, respPage } from '@/lib/resp';
import { keywordMatch } from '@/lib/sql-search';

import type { AdminHandlerContext } from '../types';

export async function GET({ request }: AdminHandlerContext) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get('pageSize') || '20'))
    );
    const search = searchParams.get('search');
    const conditions: SQL[] = [];
    const keyword = keywordMatch(search, {
      contains: [hrCompany.name, hrCompany.uen],
      exact: [hrCompany.id],
    });
    if (keyword) {
      const adminMatch = keywordMatch(search, { contains: [user.email] })!;
      conditions.push(
        or(
          keyword,
          inArray(
            hrCompany.id,
            db()
              .select({ id: hrMembership.companyId })
              .from(hrMembership)
              .innerJoin(user, eq(user.id, hrMembership.userId))
              .where(and(eq(hrMembership.role, 'admin'), adminMatch))
          )
        )!
      );
    }
    const where = conditions.length ? and(...conditions) : undefined;
    const [{ total }] = await db()
      .select({ total: count() })
      .from(hrCompany)
      .where(where);
    const companies = await db()
      .select({
        id: hrCompany.id,
        name: hrCompany.name,
        uen: hrCompany.uen,
        createdAt: hrCompany.createdAt,
      })
      .from(hrCompany)
      .where(where)
      .orderBy(desc(hrCompany.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const ids = companies.map((c: { id: string }) => c.id);
    const members = ids.length
      ? await db()
          .select({
            companyId: hrMembership.companyId,
            role: hrMembership.role,
            email: user.email,
            active: hrMembership.active,
          })
          .from(hrMembership)
          .innerJoin(user, eq(user.id, hrMembership.userId))
          .where(inArray(hrMembership.companyId, ids))
      : [];
    const items = companies.map((c: any) => {
      const rows = members.filter((m: any) => m.companyId === c.id && m.active);
      return {
        ...c,
        admins: rows
          .filter((m: any) => m.role === 'admin')
          .map((m: any) => m.email),
        memberCount: rows.length,
      };
    });
    return respPage(items, Number(total));
  } catch (error: any) {
    return respErr(error.message || 'Internal error');
  }
}

export async function POST({ request, actor }: AdminHandlerContext) {
  try {
    // The response carries a one-time password; keep it to the console.
    if (actor.tokenId)
      return respErr('Companies can only be created from the admin console', {
        status: 403,
      });
    const result = await provisionCompany(actor.userId, await request.json());
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error: any) {
    return respErr(error.message || 'Internal error', {
      status:
        Number.isInteger(error?.status) && error.status >= 400
          ? error.status
          : 400,
    });
  }
}
