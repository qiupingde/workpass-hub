import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrPayrollPaymentBatch,
  hrPayrollPaymentItem,
} from '@/config/db/hr-bank-export-schema';
import { hrCompany } from '@/config/db/hr-core-schema';
import type { BankExportSnapshot } from '@/config/hr/bank-export';
import type { HrContext } from '@/config/hr/types';

import { HrError, permissionGuard } from '../core';
import {
  accountMaskMatches,
  authorize,
  bankSessionGuard,
  maskAccount,
  open,
  scopedRow,
} from './persistence';

/** This is an explicitly normalized internal comparison sheet, never a bank parser. */
const expectedHeader = [
  'batch_reference',
  'instruction_reference',
  'account',
  'currency',
  'amount_cents',
];
const maxRows = 500;

export function parseComparisonCsv(input: string): string[][] {
  if (new TextEncoder().encode(input).length > 100_000 || input.includes('\0'))
    throw new HrError('Invalid comparison sheet.', 400);
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  const finishCell = () => {
    row.push(cell);
    cell = '';
    closed = false;
  };
  const finishRow = () => {
    finishCell();
    rows.push(row);
    row = [];
    if (rows.length > maxRows + 1)
      throw new HrError('Invalid comparison sheet.', 400);
  };
  const source = input.startsWith('\ufeff') ? input.slice(1) : input;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else if (ch === '\r' || ch === '\n')
        throw new HrError('Invalid comparison sheet.', 400);
      else cell += ch;
    } else if (ch === '"' && cell === '' && !closed) quoted = true;
    else if (ch === ',') finishCell();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      finishRow();
    } else if (closed || ch === '"')
      throw new HrError('Invalid comparison sheet.', 400);
    else cell += ch;
    if (cell.length > 200) throw new HrError('Invalid comparison sheet.', 400);
  }
  if (quoted) throw new HrError('Invalid comparison sheet.', 400);
  if (cell || row.length || closed) finishRow();
  if (
    rows.length < 2 ||
    rows[0].length !== expectedHeader.length ||
    rows[0].some((v, i) => v !== expectedHeader[i]) ||
    rows.slice(1).some((r) => r.length !== expectedHeader.length)
  )
    throw new HrError('Invalid comparison sheet.', 400);
  return rows.slice(1);
}

async function loadComparisonSnapshot(ctx: HrContext, batchId: string) {
  await authorize(ctx, 'bankExport.reconcile');
  await authorize(ctx, 'bankExport.download');
  const batch = await scopedRow<typeof hrPayrollPaymentBatch.$inferSelect>(
    ctx,
    hrPayrollPaymentBatch,
    batchId
  );
  if (batch.status !== 'submitted' || !batch.submittedReference)
    throw new HrError('Comparison requires a submitted batch.', 409);
  const frozen = await open<{ snapshot: BankExportSnapshot }>(
    batch.snapshotEncrypted
  );
  if (
    frozen.snapshot.batchId !== batch.id ||
    !Array.isArray(frozen.snapshot.items) ||
    frozen.snapshot.items.length !== batch.itemCount
  )
    throw new HrError('Batch snapshot is inconsistent.', 409);
  const items: (typeof hrPayrollPaymentItem.$inferSelect)[] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(
      and(
        eq(hrPayrollPaymentItem.companyId, ctx.companyId),
        eq(hrPayrollPaymentItem.batchId, batch.id)
      )
    );
  if (items.length !== batch.itemCount)
    throw new HrError('Batch snapshot is inconsistent.', 409);
  const byReference = new Map(
    frozen.snapshot.items.map((item) => [item.reference, item])
  );
  const byId = new Map(items.map((item) => [item.id, item]));
  const snapshotIds = new Set(
    frozen.snapshot.items.map((item) => item.instructionId)
  );
  if (
    byReference.size !== batch.itemCount ||
    snapshotIds.size !== batch.itemCount ||
    frozen.snapshot.items.some((item) => {
      const record = byId.get(item.instructionId);
      return (
        !record ||
        typeof item.reference !== 'string' ||
        !item.reference ||
        typeof item.bankAccount !== 'string' ||
        !/^\d{1,34}$/.test(item.bankAccount) ||
        !accountMaskMatches(record.accountMasked, item.bankAccount) ||
        record.bankBic !== item.bankBic ||
        record.employeeName !== item.employeeName ||
        record.payrollId !== item.payrollId ||
        record.amountCents !== item.amountCents
      );
    }) ||
    frozen.snapshot.items.reduce((sum, item) => sum + item.amountCents, 0) !==
      batch.totalAmountCents
  )
    throw new HrError('Batch snapshot is inconsistent.', 409);
  return { batch, byReference, byId, items };
}

async function recheckComparisonSnapshot(
  ctx: HrContext,
  batch: typeof hrPayrollPaymentBatch.$inferSelect,
  items: (typeof hrPayrollPaymentItem.$inferSelect)[],
  sessionId?: string
) {
  await authorize(ctx, 'bankExport.reconcile');
  await authorize(ctx, 'bankExport.download');
  const snapshot = JSON.stringify(
    items.map((item) => ({
      id: item.id,
      payroll: item.payrollId,
      name: item.employeeName,
      bic: item.bankBic,
      masked: item.accountMasked,
      amount: item.amountCents,
      status: item.status,
      version: item.version,
    }))
  );
  // Check the batch and the exact item projection in the same read transaction
  // as the current permission and authenticated session, including removals.
  await atomic(() => [
    permissionGuard(ctx),
    bankSessionGuard(ctx, sessionId),
    guard({
      table: hrCompany,
      column: 'id',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists(select 1 from ${hrPayrollPaymentBatch} b where b.id=${batch.id} and b.company_id=${ctx.companyId} and b.version=${batch.version} and b.status='submitted' and b.snapshot_encrypted=${batch.snapshotEncrypted} and b.submitted_reference=${batch.submittedReference} and b.item_count=${batch.itemCount} and b.total_amount_cents=${batch.totalAmountCents})
        and (select count(*) from ${hrPayrollPaymentItem} i where i.company_id=${ctx.companyId} and i.batch_id=${batch.id})=${items.length}
        and not exists(select 1 from json_each(${snapshot}) e left join ${hrPayrollPaymentItem} i on i.id=json_extract(e.value,'$.id') and i.company_id=${ctx.companyId} and i.batch_id=${batch.id} where i.id is null or i.payroll_id is not json_extract(e.value,'$.payroll') or i.employee_name is not json_extract(e.value,'$.name') or i.bank_bic is not json_extract(e.value,'$.bic') or i.account_masked is not json_extract(e.value,'$.masked') or i.amount_cents is not json_extract(e.value,'$.amount') or i.status is not json_extract(e.value,'$.status') or i.version is not json_extract(e.value,'$.version'))`,
      message: 'Batch changed. Refresh and retry.',
    }),
  ]);
}

/** Frozen instruction references are internal identifiers, not bank confirmations. */
export async function listBankComparisonReferences(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const input = z
    .object({ batchId: z.string().min(1).max(100) })
    .strict()
    .parse(raw);
  const { batch, byReference, byId, items } = await loadComparisonSnapshot(
    ctx,
    input.batchId
  );
  const rows = [...byReference.values()].map((item) => {
    const record = byId.get(item.instructionId)!;
    return {
      reference: item.reference,
      employeeName: record.employeeName,
      accountMasked: maskAccount(item.bankAccount),
      amountCents: record.amountCents,
    };
  });
  await recheckComparisonSnapshot(ctx, batch, items, sessionId);
  return { rows };
}

export async function previewBankComparison(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const input = z
    .object({
      batchId: z.string().min(1).max(100),
      csv: z.string().min(1).max(100_000),
    })
    .strict()
    .parse(raw);
  const { batch, byReference, items } = await loadComparisonSnapshot(
    ctx,
    input.batchId
  );
  const rows = parseComparisonCsv(input.csv);
  const frequency = new Map<string, number>();
  for (const row of rows)
    frequency.set(row[1], (frequency.get(row[1]) ?? 0) + 1);
  const matched = new Set<string>();
  const results = rows.map((row, index) => {
    const [reference, instruction, account, currency, amount] = row;
    const item = byReference.get(instruction);
    const duplicate = (frequency.get(instruction) ?? 0) > 1;
    const match =
      !duplicate &&
      reference === batch.submittedReference &&
      currency === 'SGD' &&
      /^\d{1,34}$/.test(account) &&
      /^(0|[1-9]\d{0,14})$/.test(amount) &&
      item &&
      item.bankAccount === account &&
      String(item.amountCents) === amount;
    if (match) matched.add(instruction);
    return {
      line: index + 2,
      result: duplicate
        ? ('duplicate' as const)
        : match
          ? ('matched' as const)
          : ('mismatch' as const),
    };
  });
  await recheckComparisonSnapshot(ctx, batch, items, sessionId);
  return {
    rows: results,
    matchedCount: matched.size,
    expectedCount: batch.itemCount,
    missingCount: batch.itemCount - matched.size,
  };
}
