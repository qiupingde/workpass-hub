import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import type { PayrollSettlementManualLine } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

import { CHANGED, HrError, type PayrollRow } from './shared';

export function assertWindowTranslationsOnly(
  lines: PayrollSettlementManualLine[]
) {
  if (
    lines.some(
      (line) =>
        line.labelTranslations && Object.keys(line.labelTranslations).length
    )
  )
    throw new HrError(
      'Translated payroll labels require a payroll window.',
      409
    );
}

/** An older editor must not silently erase translations it cannot represent.
 * A new editor explicitly supplies an empty object when the user clears them. */
export async function assertManualLabelCompatibility(
  ctx: HrContext,
  old: PayrollRow | undefined,
  lines: PayrollSettlementManualLine[]
) {
  if (!old?.currentCalculationId) return;
  const [calculation] = await db()
    .select({ input: hrPayrollCalculation.inputJson })
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.companyId, ctx.companyId),
        eq(hrPayrollCalculation.payrollId, old.id),
        eq(hrPayrollCalculation.id, old.currentCalculationId)
      )
    );
  if (!calculation) throw new HrError(CHANGED, 409);
  const previous = JSON.parse(calculation.input) as {
    manualLines?: PayrollSettlementManualLine[];
  };
  for (const line of lines) {
    const prior = previous.manualLines?.find((item) => item.key === line.key);
    if (
      prior?.labelTranslations &&
      Object.keys(prior.labelTranslations).length &&
      line.labelTranslations === undefined
    )
      throw new HrError(
        'This payroll contains translated labels. Upgrade the payroll editor before changing it.',
        409
      );
  }
}
