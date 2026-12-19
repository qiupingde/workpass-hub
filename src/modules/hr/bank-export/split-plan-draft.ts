import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import {
  hrBankBeneficiary,
  hrPayrollSplitPlan,
  hrPayrollSplitRule,
} from '@/config/db/hr-bank-export-schema';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertCurrentContext, HrError, permissionGuard } from '../core';
import { previewPaymentSplit } from '../operations/payment-split-preview';
import { prepareCashTransition } from '../payroll-adjustments/financial';
import { authorize, claim, metadata, persist, scopedRow } from './persistence';
import { previewSavedSplitRule } from './saved-split-preview';
import { parseStoredSplitRule } from './split-rule';

const id = z.string().trim().min(1).max(100);
const draftSchema = z
  .object({
    ruleId: id,
    ruleVersion: z.number().int().positive(),
    payrollId: id,
    payrollVersion: z.number().int().positive(),
    amountCents: z.number().int().positive().max(100_000_000),
    paymentOn: z.iso.date(),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();
const cancelSchema = z
  .object({
    id,
    version: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();
const snapshotSchema = z
  .object({
    rule: z
      .object({
        id,
        version: z.number().int().positive(),
        revision: z.number().int().positive(),
        startsOn: z.iso.date(),
        endsOn: z.iso.date().nullable(),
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
          .array(
            z.object({ id, version: z.number().int().positive() }).strict()
          )
          .max(2),
      })
      .strict(),
    allocations: z
      .array(
        z
          .object({
            key: z.string().max(100),
            method: z.enum(['bank', 'cash', 'cheque']),
            beneficiaryId: id.optional(),
            amountCents: z.number().int().nonnegative(),
          })
          .strict()
      )
      .min(1)
      .max(4),
  })
  .strict();

/** A durable proposal only. No reservation, payment, approval or bank file. */
export async function createSplitPlanDraft(
  ctx: HrContext,
  raw: unknown,
  key: string,
  fingerprint: string,
  sessionId?: string
) {
  await authorize(ctx, 'bankExport.read');
  await authorize(ctx, 'finance.read');
  const data = draftSchema.parse(raw);
  const { idempotencyKey: _key, ...request } = data;
  const preview = await previewSavedSplitRule(ctx, request);
  const payroll = await scopedRow<typeof hrPayroll.$inferSelect>(
    ctx,
    hrPayroll,
    data.payrollId
  );
  const stored = await scopedRow<typeof hrPayrollSplitRule.$inferSelect>(
    ctx,
    hrPayrollSplitRule,
    data.ruleId
  );
  if (
    payroll.version !== data.payrollVersion ||
    stored.version !== data.ruleVersion ||
    !stored.isCurrent ||
    stored.personId !== payroll.personId ||
    stored.revision !== preview.ruleRevision
  )
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  const rule = parseStoredSplitRule(stored);
  const ids = rule.expectedAccounts.map((a) => a.id);
  const accounts: Array<typeof hrBankBeneficiary.$inferSelect> = ids.length
    ? await db()
        .select()
        .from(hrBankBeneficiary)
        .where(
          and(
            eq(hrBankBeneficiary.companyId, ctx.companyId),
            eq(hrBankBeneficiary.personId, payroll.personId),
            inArray(hrBankBeneficiary.id, ids)
          )
        )
    : [];
  if (
    accounts.length !== ids.length ||
    accounts.some(
      (a) =>
        a.confirmedAt === null ||
        !rule.expectedAccounts.some(
          (e) => e.id === a.id && e.version === a.version
        )
    )
  )
    throw new HrError('Beneficiary changed. Refresh and try again.', 409);
  const planId = getUuid();
  // Capture the same lineage/obligation guards used for a real reservation,
  // but deliberately omit their write steps: a draft never holds funds.
  const financial = await prepareCashTransition(
    ctx,
    [{ payrollId: payroll.id, paidDelta: 0, reservedDelta: data.amountCents }],
    'split.draft',
    planId
  );
  const snapshot = {
    rule: {
      id: rule.id,
      version: rule.version,
      revision: rule.revision,
      startsOn: rule.startsOn,
      endsOn: rule.endsOn,
      lines: rule.lines,
      expectedAccounts: rule.expectedAccounts,
    },
    allocations: preview.lines,
  };
  return persist(
    ctx,
    'splitPlan.draft',
    key,
    fingerprint,
    { id: planId },
    (q) => [
      permissionGuard(ctx),
      ...financial.before(),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`not exists(select 1 from ${hrPayrollSplitPlan} p where p.company_id=${ctx.companyId} and p.payroll_id=${payroll.id} and p.status='draft')`,
        message: 'Payroll changed. Refresh and try again.',
      }),
      claim(
        ctx,
        hrPayroll,
        payroll.id,
        data.payrollVersion,
        and(
          eq(hrPayroll.personId, payroll.personId),
          eq(hrPayroll.status, 'approved'),
          eq(hrPayroll.currency, 'SGD'),
          sql`${hrPayroll.paidCents}+${hrPayroll.bankReservedCents}+${data.amountCents}<=${hrPayroll.grossCents}-${hrPayroll.otherDeductionsCents}-${hrPayroll.allocatedCents}`
        )
      ),
      claim(
        ctx,
        hrPayrollSplitRule,
        stored.id,
        data.ruleVersion,
        and(
          eq(hrPayrollSplitRule.isCurrent, true),
          eq(hrPayrollSplitRule.personId, payroll.personId),
          eq(hrPayrollSplitRule.linesJson, stored.linesJson),
          eq(hrPayrollSplitRule.accountsJson, stored.accountsJson)
        )
      ),
      ...accounts.map((a) =>
        claim(
          ctx,
          hrBankBeneficiary,
          a.id,
          a.version,
          and(
            eq(hrBankBeneficiary.personId, payroll.personId),
            sql`${hrBankBeneficiary.confirmedAt} is not null`
          )
        )
      ),
      q.insert(hrPayrollSplitPlan).values({
        id: planId,
        companyId: ctx.companyId,
        personId: payroll.personId,
        payrollId: payroll.id,
        payrollVersion: data.payrollVersion,
        ruleId: stored.id,
        ruleVersion: stored.version,
        ruleRevision: stored.revision,
        paymentOn: data.paymentOn,
        amountCents: data.amountCents,
        snapshotJson: JSON.stringify(snapshot),
        ...metadata(ctx),
      }),
    ],
    {
      personId: payroll.personId,
      after: {
        payrollId: payroll.id,
        ruleId: stored.id,
        ruleRevision: stored.revision,
        paymentOn: data.paymentOn,
        amountCents: data.amountCents,
        allocations: preview.lines,
        status: 'draft',
      },
    },
    undefined,
    sessionId
  );
}

export async function cancelSplitPlanDraft(
  ctx: HrContext,
  raw: unknown,
  key: string,
  fingerprint: string,
  sessionId?: string
) {
  await authorize(ctx, 'finance.read');
  const data = cancelSchema.parse(raw);
  const plan = await scopedRow<typeof hrPayrollSplitPlan.$inferSelect>(
    ctx,
    hrPayrollSplitPlan,
    data.id
  );
  if (plan.status !== 'draft' || plan.version !== data.version)
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  return persist(
    ctx,
    'splitPlan.cancel',
    key,
    fingerprint,
    { id: plan.id },
    (q) => [
      permissionGuard(ctx),
      claim(
        ctx,
        hrPayrollSplitPlan,
        plan.id,
        data.version,
        eq(hrPayrollSplitPlan.status, 'draft')
      ),
      q
        .update(hrPayrollSplitPlan)
        .set({
          status: 'cancelled',
          cancelledBy: ctx.userId,
          cancelledAt: Date.now(),
          updatedAt: Date.now(),
          version: sql`${hrPayrollSplitPlan.version}+1`,
        })
        .where(eq(hrPayrollSplitPlan.id, plan.id)),
    ],
    {
      personId: plan.personId,
      before: { status: 'draft' },
      after: { status: 'cancelled' },
      reason: data.reason,
    },
    undefined,
    sessionId
  );
}

export async function listSplitPlanDrafts(ctx: HrContext, raw: unknown) {
  await authorize(ctx, 'bankExport.read');
  await authorize(ctx, 'finance.read');
  const { payrollId } = z.object({ payrollId: id }).strict().parse(raw);
  const payroll = await scopedRow<typeof hrPayroll.$inferSelect>(
    ctx,
    hrPayroll,
    payrollId
  );
  const plans: Array<typeof hrPayrollSplitPlan.$inferSelect> = await db()
    .select()
    .from(hrPayrollSplitPlan)
    .where(
      and(
        eq(hrPayrollSplitPlan.companyId, ctx.companyId),
        eq(hrPayrollSplitPlan.payrollId, payrollId),
        eq(hrPayrollSplitPlan.personId, payroll.personId)
      )
    )
    .orderBy(desc(hrPayrollSplitPlan.createdAt))
    .limit(101);
  await assertCurrentContext(ctx);
  if (plans.length > 100)
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  return parsePlans(plans);
}

function parsePlans(plans: Array<typeof hrPayrollSplitPlan.$inferSelect>) {
  try {
    return plans.map(({ snapshotJson, ...plan }) => {
      const snapshot = snapshotSchema.parse(JSON.parse(snapshotJson));
      const { rule } = snapshot;
      const ids = rule.lines
        .filter((line) => line.method === 'bank')
        .map((line) => line.beneficiaryId!);
      const projected = previewPaymentSplit(plan.amountCents, plan.paymentOn, {
        startsOn: rule.startsOn,
        ...(rule.endsOn ? { endsOn: rule.endsOn } : {}),
        lines: rule.lines,
      });
      if (
        rule.id !== plan.ruleId ||
        rule.version !== plan.ruleVersion ||
        rule.revision !== plan.ruleRevision ||
        ids.length !== rule.expectedAccounts.length ||
        new Set(rule.expectedAccounts.map((a) => a.id)).size !== ids.length ||
        rule.expectedAccounts.some((a) => !ids.includes(a.id)) ||
        JSON.stringify(projected) !== JSON.stringify(snapshot.allocations)
      )
        throw new Error('Invalid split plan snapshot');
      return { ...plan, snapshot };
    });
  } catch {
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  }
}

/** Current draft and a stable page of cancelled history for one payroll. */
export async function listSplitPlanPage(ctx: HrContext, raw: unknown) {
  await authorize(ctx, 'bankExport.read');
  await authorize(ctx, 'finance.read');
  const { payrollId, cursor } = z
    .object({
      payrollId: id,
      cursor: z
        .object({ createdAt: z.number().int().nonnegative().safe(), id })
        .strict()
        .optional(),
    })
    .strict()
    .parse(raw);
  const payroll = await scopedRow<typeof hrPayroll.$inferSelect>(
    ctx,
    hrPayroll,
    payrollId
  );
  const scope = and(
    eq(hrPayrollSplitPlan.companyId, ctx.companyId),
    eq(hrPayrollSplitPlan.payrollId, payrollId),
    eq(hrPayrollSplitPlan.personId, payroll.personId)
  );
  const active = await db()
    .select()
    .from(hrPayrollSplitPlan)
    .where(and(scope, eq(hrPayrollSplitPlan.status, 'draft')))
    .limit(2);
  const history = await db()
    .select()
    .from(hrPayrollSplitPlan)
    .where(
      and(
        scope,
        eq(hrPayrollSplitPlan.status, 'cancelled'),
        cursor
          ? or(
              lt(hrPayrollSplitPlan.createdAt, cursor.createdAt),
              and(
                eq(hrPayrollSplitPlan.createdAt, cursor.createdAt),
                lt(hrPayrollSplitPlan.id, cursor.id)
              )
            )
          : undefined
      )
    )
    .orderBy(desc(hrPayrollSplitPlan.createdAt), desc(hrPayrollSplitPlan.id))
    .limit(51);
  await assertCurrentContext(ctx);
  if (active.length > 1)
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  const items = history.slice(0, 50);
  const last = items.at(-1);
  return {
    active: parsePlans(active)[0] ?? null,
    items: parsePlans(items),
    nextCursor:
      history.length > 50 && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}

/** Discover open drafts independently of payroll eligibility, including void payrolls. */
export async function listOpenSplitPlanDrafts(
  ctx: HrContext,
  raw: unknown
): Promise<
  Array<{
    id: string;
    version: number;
    payrollId: string;
    employeeName: string;
    period: string;
    payrollStatus: string;
    paymentOn: string;
    amountCents: number;
  }>
> {
  await authorize(ctx, 'bankExport.read');
  await authorize(ctx, 'finance.read');
  z.object({}).strict().parse(raw);
  const plans = await db()
    .select({
      id: hrPayrollSplitPlan.id,
      version: hrPayrollSplitPlan.version,
      payrollId: hrPayroll.id,
      employeeName: hrPerson.fullName,
      period: hrPayroll.period,
      payrollStatus: hrPayroll.status,
      paymentOn: hrPayrollSplitPlan.paymentOn,
      amountCents: hrPayrollSplitPlan.amountCents,
    })
    .from(hrPayrollSplitPlan)
    .innerJoin(
      hrPayroll,
      and(
        eq(hrPayroll.id, hrPayrollSplitPlan.payrollId),
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.personId, hrPayrollSplitPlan.personId)
      )
    )
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrPayrollSplitPlan.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(hrPayrollSplitPlan.companyId, ctx.companyId),
        eq(hrPayrollSplitPlan.status, 'draft')
      )
    )
    .orderBy(desc(hrPayrollSplitPlan.createdAt))
    .limit(101);
  await assertCurrentContext(ctx);
  if (plans.length > 100)
    throw new HrError('Too many open payroll plans. Contact support.', 409);
  return plans;
}

/** Cursor ordering remains stable when drafts are cancelled between pages. */
export async function listOpenSplitPlanPage(ctx: HrContext, raw: unknown) {
  await authorize(ctx, 'bankExport.read');
  await authorize(ctx, 'finance.read');
  const { cursor } = z
    .object({
      cursor: z
        .object({ createdAt: z.number().int().nonnegative().safe(), id })
        .strict()
        .optional(),
    })
    .strict()
    .parse(raw);
  const rows: Array<{
    id: string;
    version: number;
    payrollId: string;
    employeeName: string;
    period: string;
    payrollStatus: string;
    paymentOn: string;
    amountCents: number;
    createdAt: number;
  }> = await db()
    .select({
      id: hrPayrollSplitPlan.id,
      version: hrPayrollSplitPlan.version,
      payrollId: hrPayroll.id,
      employeeName: hrPerson.fullName,
      period: hrPayroll.period,
      payrollStatus: hrPayroll.status,
      paymentOn: hrPayrollSplitPlan.paymentOn,
      amountCents: hrPayrollSplitPlan.amountCents,
      createdAt: hrPayrollSplitPlan.createdAt,
    })
    .from(hrPayrollSplitPlan)
    .innerJoin(
      hrPayroll,
      and(
        eq(hrPayroll.id, hrPayrollSplitPlan.payrollId),
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.personId, hrPayrollSplitPlan.personId)
      )
    )
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrPayrollSplitPlan.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(hrPayrollSplitPlan.companyId, ctx.companyId),
        eq(hrPayrollSplitPlan.status, 'draft'),
        cursor
          ? or(
              lt(hrPayrollSplitPlan.createdAt, cursor.createdAt),
              and(
                eq(hrPayrollSplitPlan.createdAt, cursor.createdAt),
                lt(hrPayrollSplitPlan.id, cursor.id)
              )
            )
          : undefined
      )
    )
    .orderBy(desc(hrPayrollSplitPlan.createdAt), desc(hrPayrollSplitPlan.id))
    .limit(51);
  await assertCurrentContext(ctx);
  const items = rows.slice(0, 50);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      rows.length > 50 && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
