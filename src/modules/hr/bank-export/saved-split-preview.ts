import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrBankBeneficiary,
  hrPayrollSplitRule,
} from '@/config/db/hr-bank-export-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, assertPermission, HrError } from '../core';
import { previewPayrollSplitCandidate } from './payment-split-candidate';
import { parseStoredSplitRule } from './split-rule';

const id = z.string().trim().min(1).max(100);
const schema = z
  .object({
    ruleId: id,
    ruleVersion: z.number().int().positive(),
    payrollId: id,
    payrollVersion: z.number().int().positive(),
    amountCents: z.number().int().positive().max(100_000_000),
    paymentOn: z.iso.date(),
  })
  .strict();

/** Advisory preview of exactly the saved revision; never reserves or pays. */
export async function previewSavedSplitRule(ctx: HrContext, raw: unknown) {
  assertPermission(ctx, 'bankExport.read');
  assertPermission(ctx, 'bankExport.create');
  assertPermission(ctx, 'finance.read');
  await assertCurrentContext(ctx);
  const data = schema.parse(raw);
  const readPayroll = async () =>
    (
      await db()
        .select({
          id: hrPayroll.id,
          personId: hrPayroll.personId,
          version: hrPayroll.version,
        })
        .from(hrPayroll)
        .where(
          and(
            eq(hrPayroll.companyId, ctx.companyId),
            eq(hrPayroll.id, data.payrollId)
          )
        )
        .limit(1)
    )[0] as { id: string; personId: string; version: number } | undefined;
  const readRule = async () =>
    (
      await db()
        .select()
        .from(hrPayrollSplitRule)
        .where(
          and(
            eq(hrPayrollSplitRule.companyId, ctx.companyId),
            eq(hrPayrollSplitRule.id, data.ruleId)
          )
        )
        .limit(1)
    )[0] as typeof hrPayrollSplitRule.$inferSelect | undefined;
  const payroll = await readPayroll();
  const stored = await readRule();
  if (
    !payroll ||
    !stored ||
    stored.personId !== payroll.personId ||
    !stored.isCurrent ||
    stored.version !== data.ruleVersion ||
    payroll.version !== data.payrollVersion
  )
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  const rule = parseStoredSplitRule(stored);
  if (
    data.paymentOn < rule.startsOn ||
    (rule.endsOn && data.paymentOn > rule.endsOn)
  )
    throw new HrError('Invalid payroll payment split rule or amount.', 400);
  const readAccounts = async (): Promise<
    Array<{ id: string; version: number; confirmedAt: number | null }>
  > =>
    rule.expectedAccounts.length
      ? await db()
          .select({
            id: hrBankBeneficiary.id,
            version: hrBankBeneficiary.version,
            confirmedAt: hrBankBeneficiary.confirmedAt,
          })
          .from(hrBankBeneficiary)
          .where(
            and(
              eq(hrBankBeneficiary.companyId, ctx.companyId),
              eq(hrBankBeneficiary.personId, payroll.personId),
              inArray(
                hrBankBeneficiary.id,
                rule.expectedAccounts.map((a) => a.id)
              )
            )
          )
      : [];
  const matches = (accounts: Awaited<ReturnType<typeof readAccounts>>) =>
    accounts.length === rule.expectedAccounts.length &&
    rule.expectedAccounts.every((expected) =>
      accounts.some(
        (a) =>
          a.id === expected.id &&
          a.version === expected.version &&
          a.confirmedAt !== null
      )
    );
  if (!matches(await readAccounts()))
    throw new HrError('Beneficiary changed. Refresh and try again.', 409);
  const preview = await previewPayrollSplitCandidate(ctx, {
    payrollId: data.payrollId,
    payrollVersion: data.payrollVersion,
    amountCents: data.amountCents,
    paymentOn: data.paymentOn,
    rule: {
      startsOn: rule.startsOn,
      ...(rule.endsOn ? { endsOn: rule.endsOn } : {}),
      lines: rule.lines,
    },
  });
  const finalRule = await readRule();
  const finalPayroll = await readPayroll();
  const finalAccounts = await readAccounts();
  await assertCurrentContext(ctx);
  if (
    !finalRule ||
    !finalRule.isCurrent ||
    finalRule.version !== stored.version ||
    finalRule.personId !== stored.personId ||
    finalRule.startsOn !== stored.startsOn ||
    finalRule.endsOn !== stored.endsOn ||
    finalRule.linesJson !== stored.linesJson ||
    finalRule.accountsJson !== stored.accountsJson ||
    !finalPayroll ||
    finalPayroll.personId !== payroll.personId ||
    finalPayroll.version !== payroll.version ||
    !matches(finalAccounts)
  )
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  return {
    ...preview,
    ruleId: rule.id,
    ruleRevision: rule.revision,
    ruleVersion: rule.version,
  };
}
