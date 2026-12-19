import { z } from 'zod';

import { atomic } from '@/core/db/atomic';
import { getContext, permissionGuard } from '@/modules/hr/core';
import {
  authorizePayrollImport,
  previewCompanyPayrollWorkbook,
} from '@/modules/hr/payroll-import/company-preview';
import { readPayrollWorkbook } from '@/modules/hr/payroll-import/xlsx-workbook';
import { respData } from '@/lib/resp';

import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from './http';
import { noticeSessionGuard, trustedNoticeSession } from './notice-session';

const querySchema = z
  .object({
    companyId: z.string().min(1).max(100),
    mode: z.enum(['inspect', 'preview']),
    sheetId: z.string().min(1).max(128).optional(),
    headerRow: z.coerce.number().int().min(1).max(1_048_576).optional(),
    employeeCode: z.coerce.number().int().min(0).max(49).optional(),
    period: z.coerce.number().int().min(0).max(49).optional(),
    gross: z.coerce.number().int().min(0).max(49).optional(),
    deductions: z.coerce.number().int().min(0).max(49).optional(),
    coverageStart: z.string().max(10).optional(),
    coverageEnd: z.string().max(10).optional(),
  })
  .strict();

/** Upload is transient and read-only. No payroll or import batch is created. */
export async function handlePayrollImportPreview(request: Request) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    const url = new URL(request.url);
    const params = Array.from(url.searchParams.keys());
    if (new Set(params).size !== params.length)
      throw new HttpError('Duplicate parameters.');
    const data = querySchema.parse(Object.fromEntries(url.searchParams));
    const ctx = await getContext(user.id, data.companyId);
    await authorizePayrollImport(ctx);
    // Old clients assume a zero count means no overlap even when a historical
    // payroll lacks a verifiable window. Never return that ambiguous result.
    if (
      data.mode === 'preview' &&
      (data.coverageStart !== undefined || data.coverageEnd !== undefined) &&
      request.headers.get('X-WorkPass-Import-Coverage') !== 'v2'
    )
      throw new HttpError(
        'Update the client before checking payroll coverage.',
        409
      );
    if (request.headers.get('content-type') !== 'application/octet-stream')
      throw new HttpError('XLSX binary upload is required.');
    const bytes = await limitedBody(request, 2_000_000);
    let result: unknown;
    if (data.mode === 'inspect') {
      const sheets = readPayrollWorkbook(bytes);
      result = {
        sheets: sheets.map((sheet) => ({
          id: sheet.id,
          name: sheet.name,
          state: sheet.state,
          rows: sheet.rows.slice(0, 10).map((row) => ({
            row: row.row,
            hidden: row.hidden,
            cells: row.cells.map((cell) => ({
              column: cell.column,
              kind: cell.kind,
              hidden: cell.hidden,
              value:
                row.hidden ||
                cell.hidden ||
                cell.kind === 'formula' ||
                sheet.state !== 'visible'
                  ? ''
                  : cell.value,
            })),
          })),
        })),
      };
      await authorizePayrollImport(ctx);
    } else {
      result = await previewCompanyPayrollWorkbook(
        ctx,
        bytes,
        {
          sheetId: data.sheetId,
          headerRow: data.headerRow,
          mapping: {
            employeeCode: data.employeeCode,
            period: data.period,
            gross: data.gross,
            deductions: data.deductions,
          },
        },
        data.coverageStart === undefined && data.coverageEnd === undefined
          ? undefined
          : { startOn: data.coverageStart, endOn: data.coverageEnd }
      );
    }
    // The upload and workbook processing can take long enough for the session
    // or the caller's company permissions to be revoked while in flight.
    await authorizePayrollImport(ctx);
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
    ]);
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}
