import { ApiError } from '@/lib/api-client';

export const payrollRecoveryPrefix = 'workpass-payroll-settlement-pending:';
export const payrollRecoveryUserPrefix = (userId: string) =>
  payrollRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export const payrollActions = [
  'policy.save',
  'policy.publish',
  'draft.create',
  'draft.refresh',
  'approve',
  'void',
  'voidAndReopen',
  'publication.publish',
  'publication.withdraw',
  'acknowledge',
  'payroll.allocate',
  'payroll.unallocate',
  'payment.create',
  'payment.reverse',
] as const;
export const legacyFinanceAction = (action: string) =>
  [
    'payroll.allocate',
    'payroll.unallocate',
    'payment.create',
    'payment.reverse',
  ].includes(action);
export interface PayrollPending {
  /** Missing means an original M3A endpoint. Never upgrade a saved unknown request. */
  endpoint?: 'settlement_v1' | 'windows_v2';
  companyId: string;
  targetPayrollId?: string;
  action: (typeof payrollActions)[number];
  data: Record<string, unknown> & { idempotencyKey: string };
}
export function validPayrollPending(
  v: unknown,
  companyId: string
): v is PayrollPending {
  if (!v || typeof v !== 'object') return false;
  const p = v as PayrollPending;
  return (
    p.companyId === companyId &&
    (p.endpoint === undefined ||
      p.endpoint === 'settlement_v1' ||
      p.endpoint === 'windows_v2') &&
    payrollActions.includes(p.action) &&
    !(
      p.endpoint === 'windows_v2' &&
      (p.action.startsWith('policy.') || legacyFinanceAction(p.action))
    ) &&
    (!legacyFinanceAction(p.action) ||
      (typeof p.targetPayrollId === 'string' &&
        !!p.targetPayrollId &&
        p.targetPayrollId.length <= 100)) &&
    !!p.data &&
    typeof p.data === 'object' &&
    !Array.isArray(p.data) &&
    typeof p.data.idempotencyKey === 'string' &&
    p.data.idempotencyKey.length >= 8 &&
    p.data.idempotencyKey.length <= 120 &&
    JSON.stringify(p).length <= 400000
  );
}
export const payrollRejectionIsCertain = (
  e: unknown,
  attempt: 'initial' | 'recovery' = 'initial'
) =>
  attempt === 'initial' &&
  e instanceof ApiError &&
  e.responseValidated &&
  [400, 401, 403, 404, 409, 413, 422, 429].includes(e.httpStatus ?? 0);
export function payrollResult(
  v: unknown,
  action?: PayrollPending['action']
): v is import('@/config/hr/payroll-settlement').PayrollSettlementMutationResult {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  const expected = action
    ? action.startsWith('policy.')
      ? 'policy'
      : action.startsWith('publication.')
        ? 'publication'
        : action === 'acknowledge'
          ? 'acknowledgement'
          : 'payroll'
    : null;
  return (
    (!expected || r.entity === expected) &&
    ['policy', 'payroll', 'publication', 'acknowledgement'].includes(
      String(r.entity)
    ) &&
    typeof r.id === 'string' &&
    !!r.id &&
    Number.isInteger(r.version) &&
    Number(r.version) > 0 &&
    (r.payrollId === null || typeof r.payrollId === 'string') &&
    (r.reopenedPayrollId === null || typeof r.reopenedPayrollId === 'string')
  );
}
export function snapshotPayrollPending(
  companyId: string,
  action: PayrollPending['action'],
  data: Record<string, unknown>,
  key: string,
  targetPayrollId?: string,
  endpoint?: PayrollPending['endpoint']
): PayrollPending {
  const p: unknown = JSON.parse(
    JSON.stringify({
      companyId,
      action,
      ...(targetPayrollId ? { targetPayrollId } : {}),
      ...(endpoint ? { endpoint } : {}),
      data: { ...data, idempotencyKey: key },
    })
  );
  if (!validPayrollPending(p, companyId))
    throw Error('Invalid payroll command');
  return p;
}

export function payrollRequestPath(
  request: Pick<PayrollPending, 'action' | 'endpoint'>
) {
  if (legacyFinanceAction(request.action)) return '/api/hr/command';
  return request.endpoint === 'windows_v2'
    ? '/api/hr/payroll-windows'
    : '/api/hr/payroll-settlement';
}

export function payrollResponseForRequest(
  value: unknown,
  request: PayrollPending
): {
  id: string;
  entity?: string;
  payrollId?: string | null;
  reopenedPayrollId?: string | null;
} {
  if (legacyFinanceAction(request.action)) {
    if (
      !value ||
      typeof value !== 'object' ||
      typeof (value as { id?: unknown }).id !== 'string' ||
      !(value as { id: string }).id
    )
      throw Error('Invalid legacy payroll response');
    return {
      id: (value as { id: string }).id,
      payrollId: request.targetPayrollId,
    };
  }
  if (!payrollResult(value, request.action))
    throw Error('Invalid payroll response');
  return value;
}
