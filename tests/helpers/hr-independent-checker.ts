import { randomUUID } from 'node:crypto';

import type { HrContext } from '../../src/config/hr/types';

/**
 * Maker-checker fixtures: a second active admin in the same company. Payroll
 * approval and beneficiary confirmation must come from someone other than the
 * maker, so tests use this context for the checker step.
 */
export async function independentChecker(
  ctx: Pick<HrContext, 'companyId'>,
  role = 'admin'
): Promise<HrContext> {
  const { db } = await import('../../src/core/db');
  const { hrMembership } = await import('../../src/config/db/hr-core-schema');
  const { getContext } = await import('../../src/modules/hr/core');
  const userId = 'checker-' + randomUUID();
  await db().insert(hrMembership).values({
    id: randomUUID(),
    companyId: ctx.companyId,
    userId,
    role,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return getContext(userId, ctx.companyId);
}

const checkers = new Map<string, Promise<HrContext>>();
/** One reusable checker per company keeps fixtures small. */
export function checkerFor(ctx: Pick<HrContext, 'companyId'>) {
  let checker = checkers.get(ctx.companyId);
  if (!checker) {
    checker = independentChecker(ctx);
    checkers.set(ctx.companyId, checker);
  }
  return checker;
}
