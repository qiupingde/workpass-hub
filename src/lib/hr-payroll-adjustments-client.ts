import type {
  PayrollAdjustmentCommandData,
  PayrollAdjustmentPreview,
  PayrollAdjustmentQueryResult,
} from '@/config/hr/payroll-adjustments';

import { apiGet, apiPost } from './api-client';

export const payrollAdjustmentsPath = '/api/hr/payroll-adjustments';
export const readPayrollAdjustments = <
  V extends keyof PayrollAdjustmentQueryResult,
>(
  companyId: string,
  view: V,
  params: Record<string, string> = {},
  signal?: AbortSignal
) =>
  apiGet<PayrollAdjustmentQueryResult[V]>(
    payrollAdjustmentsPath +
      '?' +
      new URLSearchParams({ ...params, companyId, view }),
    { signal }
  );
export const previewPayrollAdjustments = (
  companyId: string,
  data: PayrollAdjustmentCommandData['preview'],
  signal?: AbortSignal
) =>
  apiPost<PayrollAdjustmentPreview>(
    payrollAdjustmentsPath,
    { companyId, action: 'preview', data },
    { signal }
  );
