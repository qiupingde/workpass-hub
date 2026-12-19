import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrMembership,
  hrPerson,
  hrPersonSelfAccess,
} from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollPublication } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';

import { requirePayrollRead } from './access';
import { finalEmployeeAuthorization } from './publication-final';
import { HrError, id, type PayrollRow } from './shared';

/** Capture a version and repeat authorization immediately before returning data. */
export async function bindPayrollSection(
  ctx: HrContext,
  raw: Record<string, unknown>,
  payroll: PayrollRow,
  management: boolean
) {
  // A later publication may expose a different calculation. Capture the
  // exact publication before reading any section; a mere final access check
  // would also accept a withdrawal followed by a new publication.
  const [employeePublication] =
    !management && payroll.mode === 'source'
      ? await db()
          .select()
          .from(hrPayrollPublication)
          .where(
            and(
              eq(hrPayrollPublication.companyId, ctx.companyId),
              eq(hrPayrollPublication.personId, ctx.personId!),
              eq(hrPayrollPublication.payrollId, payroll.id),
              eq(
                hrPayrollPublication.calculationId,
                payroll.currentCalculationId ?? ''
              ),
              eq(hrPayrollPublication.status, 'published')
            )
          )
          .limit(1)
      : [];
  if (!management && payroll.mode === 'source' && !employeePublication)
    throw new HrError('Payroll publication changed.', 409);
  // Optional optimistic read binding preserves old clients. New clients must
  // check the echoed stamp as well, so an older server cannot silently ignore
  // the requested binding. A stamp binds one section page, not a transaction
  // spanning multiple requests.
  const hasExpectedPublication =
    raw.expectedPublicationId !== undefined ||
    raw.expectedPublicationContentVersion !== undefined;
  let sectionReadStamp:
    | {
        payrollId: string;
        publicationId: string;
        publicationContentVersion: number;
        calculationId: string;
      }
    | {
        payrollId: string;
        payrollVersion: number;
        calculationId: string | null;
      }
    | undefined;
  if (hasExpectedPublication) {
    if (management || !employeePublication)
      throw new HrError('Payroll publication binding is unavailable.', 400);
    const expectedId = id.parse(raw.expectedPublicationId);
    const expectedContentVersion = z.coerce
      .number()
      .int()
      .positive()
      .parse(raw.expectedPublicationContentVersion);
    if (
      employeePublication.id !== expectedId ||
      employeePublication.contentVersion !== expectedContentVersion
    )
      throw new HrError('Payroll publication changed.', 409);
    sectionReadStamp = {
      payrollId: payroll.id,
      publicationId: employeePublication.id,
      publicationContentVersion: employeePublication.contentVersion,
      calculationId: employeePublication.calculationId,
    };
  }
  if (raw.expectedPayrollVersion !== undefined) {
    if (!management || hasExpectedPublication)
      throw new HrError('Payroll version binding is unavailable.', 400);
    const expectedVersion = z.coerce
      .number()
      .int()
      .positive()
      .parse(raw.expectedPayrollVersion);
    if (payroll.version !== expectedVersion)
      throw new HrError('Payroll changed during the read.', 409);
    sectionReadStamp = {
      payrollId: payroll.id,
      payrollVersion: payroll.version,
      calculationId: raw.calculationId
        ? id.parse(raw.calculationId)
        : payroll.currentCalculationId,
    };
  }
  const assertSectionStillReadable = async () => {
    const final = (await requirePayrollRead(ctx, payroll.id, raw.scope))
      .payroll;
    if (
      management &&
      (final.version !== payroll.version ||
        final.currentCalculationId !== payroll.currentCalculationId ||
        final.status !== payroll.status)
    )
      throw new HrError('Payroll changed during the read.', 409);
    if (!employeePublication) {
      if (
        !management &&
        (final.status !== payroll.status ||
          final.snapshotJson !== payroll.snapshotJson ||
          final.currentCalculationId !== payroll.currentCalculationId)
      )
        throw new HrError('Payroll changed during the read.', 409);
      return;
    }
    const [stillPublished] = await db()
      .select({ id: hrPayrollPublication.id })
      .from(hrPayrollPublication)
      .where(
        and(
          eq(hrPayrollPublication.companyId, ctx.companyId),
          eq(hrPayrollPublication.personId, ctx.personId!),
          eq(hrPayrollPublication.payrollId, payroll.id),
          eq(hrPayrollPublication.id, employeePublication.id),
          eq(
            hrPayrollPublication.calculationId,
            employeePublication.calculationId
          ),
          eq(hrPayrollPublication.status, 'published'),
          eq(hrPayrollPublication.revision, employeePublication.revision),
          eq(
            hrPayrollPublication.contentVersion,
            employeePublication.contentVersion
          ),
          eq(hrPayrollPublication.version, employeePublication.version),
          finalEmployeeAuthorization(ctx),
          sql`exists(select 1 from ${hrMembership} m where m.id=${ctx.membershipId} and m.company_id=${ctx.companyId} and m.person_id=${ctx.personId!} and m.self_payslip_enabled=1 and exists(select 1 from ${hrPerson} person where person.company_id=${ctx.companyId} and person.id=m.person_id) and not exists(select 1 from ${hrPersonSelfAccess} a where a.company_id=${ctx.companyId} and a.person_id=m.person_id and a.payslip_enabled=0))`,
          sql`exists(select 1 from ${hrPayroll} p where p.id=${payroll.id} and p.company_id=${ctx.companyId} and p.person_id=${ctx.personId!} and p.status=${payroll.status} and p.current_calculation_id is ${payroll.currentCalculationId} and p.snapshot_json is ${payroll.snapshotJson})`
        )
      )
      .limit(1);
    if (!stillPublished) throw new HrError('Payroll publication changed.', 409);
  };
  return { sectionReadStamp, assertSectionStillReadable };
}
