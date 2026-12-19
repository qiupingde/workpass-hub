import { noticeSessionPredicate } from '@/server/hr/notice-session';
import { eq } from 'drizzle-orm';

import { atomic, guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { permissionGuard } from './context';

export const employeeAccessSessionError = 'Employee access session expired.';
/** Only HTTP adapters supply a server-authenticated session ID. */
export function employeeAccessSessionGuard(ctx: HrContext, sessionId?: string) {
  if (!sessionId) return false;
  return guard({
    table: hrCompany,
    column: 'updatedAt',
    where: eq(hrCompany.id, ctx.companyId),
    require: noticeSessionPredicate(ctx, sessionId)!,
    message: employeeAccessSessionError,
  });
}
export async function recheckEmployeeAccessRead(
  ctx: HrContext,
  sessionId: string
) {
  await atomic(() => [
    permissionGuard(ctx),
    employeeAccessSessionGuard(ctx, sessionId),
  ]);
}
