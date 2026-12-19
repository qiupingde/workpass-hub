import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';

export function assignmentCondition(
  ctx: HrContext,
  personId: string,
  siteId: string,
  date: string
) {
  return sql`exists (select 1 from ${hrAssignment} where ${hrAssignment.companyId} = ${ctx.companyId} and ${hrAssignment.personId} = ${personId} and ${hrAssignment.siteId} = ${siteId} and ${hrAssignment.startOn} <= ${date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${date}) ${ctx.role === 'foreman' ? sql`and ${hrAssignment.foremanUserId} = ${ctx.userId}` : sql``})`;
}

export function assignmentGuard(
  ctx: HrContext,
  personId: string,
  siteId: string,
  date: string
) {
  return guard({
    table: hrPerson,
    column: 'companyId',
    where: and(
      eq(hrPerson.id, personId),
      eq(hrPerson.companyId, ctx.companyId)
    ),
    require: assignmentCondition(ctx, personId, siteId, date),
    message: 'Worker is not assigned to this site for that date',
  });
}
