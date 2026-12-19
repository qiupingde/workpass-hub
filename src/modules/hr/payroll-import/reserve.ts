import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrPayrollImportBatch } from '@/config/db/hr-payroll-import-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, HrError, permissionGuard } from '../core';
import { stable } from '../operations/write';
import {
  authorizePayrollImport,
  previewCompanyPayrollWorkbook,
} from './company-preview';
import { parseImportCoverage } from './coverage';

const column = z.number().int().min(0).max(49);
const options = z
  .object({
    sheetId: z.string().min(1).max(128),
    headerRow: z.number().int().min(1).max(1_048_576),
    mapping: z
      .object({
        employeeCode: column,
        period: column,
        gross: column,
        deductions: column,
      })
      .strict(),
  })
  .strict();
const sha = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');

/** Internal reservation only. Re-upload and full revalidation are required before any future write. */
export async function reservePayrollImport(
  ctx: HrContext,
  bytes: Uint8Array,
  raw: unknown
) {
  await authorizePayrollImport(ctx);
  const input = z
    .object({
      requestKey: z.string().min(8).max(120),
      options,
      coverage: z.unknown(),
    })
    .strict()
    .parse(raw);
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 1 ||
    bytes.byteLength > 2_000_000
  )
    throw new HrError('Invalid workbook size.', 400);
  const workbook = Uint8Array.from(bytes);
  const coverage = parseImportCoverage(input.coverage);
  const fileHash = sha(workbook);
  const requestHash = sha(
    stable({ version: 1, fileHash, options: input.options, coverage })
  );
  async function existing() {
    const rows = await db()
      .select()
      .from(hrPayrollImportBatch)
      .where(
        and(
          eq(hrPayrollImportBatch.companyId, ctx.companyId),
          eq(hrPayrollImportBatch.requestKey, input.requestKey)
        )
      );
    const row = rows[0];
    if (!row) return null;
    await authorizePayrollImport(ctx);
    if (
      row.createdBy !== ctx.userId ||
      row.requestHash !== requestHash ||
      row.fileHash !== fileHash ||
      row.state !== 'reserved'
    )
      throw new HrError('Import request key already used.', 409);
    return { id: row.id, state: 'reserved' as const };
  }
  const old = await existing();
  if (old) return old;
  // Validate the file and obtain a fresh authorization check. No preview result
  // is stored or accepted as proof that payroll can subsequently be written.
  await previewCompanyPayrollWorkbook(ctx, workbook, input.options, coverage);
  const id = getUuid();
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrPayrollImportBatch).values({
        id,
        companyId: ctx.companyId,
        createdBy: ctx.userId,
        requestKey: input.requestKey,
        fileHash,
        requestHash,
        state: 'reserved',
        createdAt: Date.now(),
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll_import',
          entityId: id,
          action: 'payroll-import.reserve',
          sensitivity: 'finance',
        })
      ),
    ]);
  } catch (error) {
    const replay = await existing();
    if (replay) return replay;
    const duplicate = await db()
      .select({ id: hrPayrollImportBatch.id })
      .from(hrPayrollImportBatch)
      .where(
        and(
          eq(hrPayrollImportBatch.companyId, ctx.companyId),
          eq(hrPayrollImportBatch.fileHash, fileHash)
        )
      );
    await authorizePayrollImport(ctx);
    if (duplicate.length)
      throw new HrError('Workbook already reserved for this company.', 409);
    throw error;
  }
  await authorizePayrollImport(ctx);
  return { id, state: 'reserved' as const };
}
