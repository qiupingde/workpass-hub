import type {
  PayrollSettlementAction,
  PayrollSettlementCommand,
  PayrollSettlementCommandResult,
  PayrollSettlementReadResult,
} from '@/config/hr/payroll-settlement';

import { apiGet, apiPost } from './api-client';

export const readPayrollSettlement = <
  V extends keyof PayrollSettlementReadResult,
>(
  companyId: string,
  view: V,
  params: Record<string, string> = {},
  signal?: AbortSignal
) =>
  apiGet<PayrollSettlementReadResult[V]>(
    '/api/hr/payroll-settlement?' +
      new URLSearchParams({ companyId, view, ...params }),
    { signal }
  );
export function previewPayrollSettlement<A extends 'preview' | 'policy.test'>(
  companyId: string,
  action: A,
  data: Extract<PayrollSettlementCommand, { action: A }>['data'],
  signal?: AbortSignal
) {
  return apiPost<PayrollSettlementCommandResult[A]>(
    '/api/hr/payroll-settlement',
    { companyId, action, data },
    { signal }
  );
}
export const writePayrollSettlement = <A extends PayrollSettlementAction>(
  command: Extract<PayrollSettlementCommand, { action: A }>
) =>
  apiPost<PayrollSettlementCommandResult[A]>(
    '/api/hr/payroll-settlement',
    command
  );
