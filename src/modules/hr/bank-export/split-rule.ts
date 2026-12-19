import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import {
  hrBankBeneficiary,
  hrPayrollSplitRule,
} from '@/config/db/hr-bank-export-schema';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertCurrentContext,
  HrError,
  permissionGuard,
  requirePerson,
} from '../core';
import { previewPaymentSplit } from '../operations/payment-split-preview';
import { authorize, claim, metadata, persist, scopedRow } from './persistence';

const id = z.string().trim().min(1).max(100);
const schema = z
  .object({
    id: id.optional(),
    version: z.number().int().positive().optional(),
    personId: id,
    startsOn: z.iso.date(),
    endsOn: z.iso.date().optional(),
    lines: z
      .array(
        z
          .object({
            key: z.string().max(100),
            method: z.enum(['bank', 'cash', 'cheque']),
            beneficiaryId: id.optional(),
            basisPoints: z.number().int(),
            remainderPriority: z.number().int(),
          })
          .strict()
      )
      .min(1)
      .max(4),
    expectedAccounts: z
      .array(z.object({ id, version: z.number().int().positive() }).strict())
      .max(2),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();

/** Saved configuration is not a payment or an approved payment plan. */
export async function saveSplitRule(
  ctx: HrContext,
  raw: unknown,
  key: string,
  fingerprint: string,
  sessionId?: string
) {
  await authorize(ctx, 'bankExport.beneficiary.write');
  await authorize(ctx, 'finance.read');
  const data = schema.parse(raw);
  if ((data.id === undefined) !== (data.version === undefined))
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  await requirePerson(ctx, data.personId);
  try {
    previewPaymentSplit(10000, data.startsOn, {
      startsOn: data.startsOn,
      endsOn: data.endsOn,
      lines: data.lines,
    });
  } catch {
    throw new HrError('Invalid payroll payment split rule or amount.', 400);
  }
  const ids = data.lines
    .filter((line) => line.method === 'bank')
    .map((line) => line.beneficiaryId!);
  if (
    ids.length !== data.expectedAccounts.length ||
    new Set(data.expectedAccounts.map((a) => a.id)).size !== ids.length ||
    data.expectedAccounts.some((a) => !ids.includes(a.id))
  )
    throw new HrError('Beneficiary changed. Refresh and try again.', 409);
  const accounts: Array<typeof hrBankBeneficiary.$inferSelect> = ids.length
    ? await db()
        .select()
        .from(hrBankBeneficiary)
        .where(
          and(
            eq(hrBankBeneficiary.companyId, ctx.companyId),
            eq(hrBankBeneficiary.personId, data.personId),
            inArray(hrBankBeneficiary.id, ids)
          )
        )
    : [];
  if (
    accounts.length !== ids.length ||
    accounts.some(
      (account) =>
        account.confirmedAt === null ||
        !data.expectedAccounts.some(
          (a) => a.id === account.id && a.version === account.version
        )
    )
  )
    throw new HrError('Confirm employee bank details before preview.', 409);
  const old = data.id
    ? await scopedRow<typeof hrPayrollSplitRule.$inferSelect>(
        ctx,
        hrPayrollSplitRule,
        data.id
      )
    : undefined;
  if (
    old &&
    (!old.isCurrent ||
      old.personId !== data.personId ||
      old.version !== data.version)
  )
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  const ruleKey = old?.ruleKey ?? getUuid(),
    newId = getUuid();
  const overlap = await db()
    .select({ id: hrPayrollSplitRule.id })
    .from(hrPayrollSplitRule)
    .where(
      and(
        eq(hrPayrollSplitRule.companyId, ctx.companyId),
        eq(hrPayrollSplitRule.personId, data.personId),
        eq(hrPayrollSplitRule.isCurrent, true),
        sql`${hrPayrollSplitRule.ruleKey} <> ${ruleKey}`,
        sql`(${hrPayrollSplitRule.endsOn} is null or ${hrPayrollSplitRule.endsOn} >= ${data.startsOn})`,
        sql`(${data.endsOn ?? null} is null or ${hrPayrollSplitRule.startsOn} <= ${data.endsOn ?? null})`
      )
    )
    .limit(1);
  if (overlap.length)
    throw new HrError('Payroll split rule dates overlap.', 409);
  const linesJson = JSON.stringify(data.lines);
  return persist(
    ctx,
    'splitRule.save',
    key,
    fingerprint,
    { id: newId },
    (q) => [
      permissionGuard(ctx),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists (select 1 from ${hrPerson} p where p.id=${data.personId} and p.company_id=${ctx.companyId}) and not exists (select 1 from ${hrPayrollSplitRule} r where r.company_id=${ctx.companyId} and r.person_id=${data.personId} and r.is_current=1 and r.rule_key<>${ruleKey} and (r.ends_on is null or r.ends_on>=${data.startsOn}) and (${data.endsOn ?? null} is null or r.starts_on<=${data.endsOn ?? null}))`,
        message: 'Payroll changed. Refresh and try again.',
      }),
      ...accounts.map((account) =>
        claim(
          ctx,
          hrBankBeneficiary,
          account.id,
          account.version,
          and(
            eq(hrBankBeneficiary.personId, data.personId),
            sql`${hrBankBeneficiary.confirmedAt} is not null`
          )
        )
      ),
      ...(old
        ? [
            claim(
              ctx,
              hrPayrollSplitRule,
              old.id,
              old.version,
              and(
                eq(hrPayrollSplitRule.isCurrent, true),
                eq(hrPayrollSplitRule.personId, data.personId)
              )
            ),
            q
              .update(hrPayrollSplitRule)
              .set({
                isCurrent: false,
                version: sql`${hrPayrollSplitRule.version}+1`,
                updatedAt: Date.now(),
              })
              .where(eq(hrPayrollSplitRule.id, old.id)),
          ]
        : []),
      q.insert(hrPayrollSplitRule).values({
        id: newId,
        companyId: ctx.companyId,
        personId: data.personId,
        ruleKey,
        revision: (old?.revision ?? 0) + 1,
        isCurrent: true,
        startsOn: data.startsOn,
        endsOn: data.endsOn ?? null,
        linesJson,
        accountsJson: JSON.stringify(data.expectedAccounts),
        ...metadata(ctx),
      }),
    ],
    {
      personId: data.personId,
      before: old
        ? {
            id: old.id,
            revision: old.revision,
            startsOn: old.startsOn,
            endsOn: old.endsOn,
            lines: JSON.parse(old.linesJson),
            expectedAccounts: JSON.parse(old.accountsJson),
          }
        : undefined,
      after: {
        id: newId,
        revision: (old?.revision ?? 0) + 1,
        startsOn: data.startsOn,
        endsOn: data.endsOn ?? null,
        lines: data.lines,
        expectedAccounts: data.expectedAccounts,
      },
    },
    undefined,
    sessionId
  );
}

export async function listSplitRules(ctx: HrContext, raw: unknown) {
  await authorize(ctx, 'bankExport.read');
  await authorize(ctx, 'finance.read');
  const { personId } = z.object({ personId: id }).strict().parse(raw);
  await requirePerson(ctx, personId);
  const rows: Array<typeof hrPayrollSplitRule.$inferSelect> = await db()
    .select()
    .from(hrPayrollSplitRule)
    .where(
      and(
        eq(hrPayrollSplitRule.companyId, ctx.companyId),
        eq(hrPayrollSplitRule.personId, personId)
      )
    )
    .orderBy(
      desc(hrPayrollSplitRule.createdAt),
      desc(hrPayrollSplitRule.revision)
    )
    .limit(101);
  await assertCurrentContext(ctx);
  if (rows.length > 100)
    throw new HrError('Too many saved payroll split rules to display.', 409);
  return rows.map(parseStoredSplitRule);
}

export function parseStoredSplitRule(
  row: typeof hrPayrollSplitRule.$inferSelect
) {
  try {
    const { linesJson, accountsJson, ...rule } = row;
    const lines = schema.shape.lines.parse(JSON.parse(linesJson));
    const expectedAccounts = schema.shape.expectedAccounts.parse(
      JSON.parse(accountsJson)
    );
    previewPaymentSplit(10000, rule.startsOn, {
      startsOn: rule.startsOn,
      endsOn: rule.endsOn ?? undefined,
      lines,
    });
    const ids = lines
      .filter((line) => line.method === 'bank')
      .map((line) => line.beneficiaryId!);
    if (
      ids.length !== expectedAccounts.length ||
      new Set(expectedAccounts.map((a) => a.id)).size !== ids.length ||
      expectedAccounts.some((a) => !ids.includes(a.id))
    )
      throw new Error('Invalid saved split rule');
    return { ...rule, lines, expectedAccounts };
  } catch {
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  }
}
