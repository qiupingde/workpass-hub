import type {
  PayrollAdjustmentAction,
  PayrollAdjustmentMutationResult,
} from '@/config/hr/payroll-adjustments';
import { ApiError } from '@/lib/api-client';

export const adjustmentRecoveryPrefix = 'workpass-payroll-adjustments-pending:';
export const adjustmentRecoveryUserPrefix = (userId: string) =>
  adjustmentRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export type AdjustmentWriteAction = Exclude<PayrollAdjustmentAction, 'preview'>;
export const adjustmentActions = [
  'draft.create',
  'draft.refresh',
  'approve',
  'cancel',
  'publication.publish',
  'publication.withdraw',
  'acknowledge',
  'cashReturn.create',
  'cashReturn.reverse',
  'leaveSource.draft.create',
  'leaveSource.approve',
  'leaveSource.draft.cancel',
  'cashReturn.source.create',
  'cashReturn.source.reverse',
] as const satisfies readonly AdjustmentWriteAction[];
export interface AdjustmentPending {
  endpoint: 'adjustments_v3';
  companyId: string;
  targetCaseId?: string;
  action: AdjustmentWriteAction;
  data: Record<string, unknown> & { idempotencyKey: string };
}
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 100;
export function validAdjustmentPending(
  value: unknown,
  companyId: string
): value is AdjustmentPending {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const p = value as AdjustmentPending;
  try {
    return (
      p.endpoint === 'adjustments_v3' &&
      p.companyId === companyId &&
      adjustmentActions.includes(p.action) &&
      (p.targetCaseId === undefined || validId(p.targetCaseId)) &&
      !!p.data &&
      typeof p.data === 'object' &&
      !Array.isArray(p.data) &&
      typeof p.data.idempotencyKey === 'string' &&
      p.data.idempotencyKey.length >= 8 &&
      p.data.idempotencyKey.length <= 120 &&
      new TextEncoder().encode(JSON.stringify(p)).byteLength <= 400000
    );
  } catch {
    return false;
  }
}
export function snapshotAdjustmentPending(
  companyId: string,
  action: AdjustmentWriteAction,
  data: Record<string, unknown>,
  key: string,
  targetCaseId?: string
): AdjustmentPending {
  const result: unknown = JSON.parse(
    JSON.stringify({
      endpoint: 'adjustments_v3',
      companyId,
      action,
      ...(targetCaseId ? { targetCaseId } : {}),
      data: { ...data, idempotencyKey: key },
    })
  );
  if (!validAdjustmentPending(result, companyId))
    throw Error('Invalid adjustment command');
  return result;
}
export function adjustmentResult(
  value: unknown,
  request: AdjustmentPending
): value is PayrollAdjustmentMutationResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as PayrollAdjustmentMutationResult;
  const expectedEntity = request.action.startsWith('publication.')
    ? 'publication'
    : request.action === 'acknowledge'
      ? 'acknowledgement'
      : request.action.startsWith('cashReturn.')
        ? 'cash_return'
        : 'adjustment';
  return (
    result.entity === expectedEntity &&
    validId(result.id) &&
    validId(result.caseId) &&
    Number.isSafeInteger(result.version) &&
    result.version > 0 &&
    (!request.targetCaseId || result.caseId === request.targetCaseId)
  );
}
/** A later denial does not disprove an earlier success whose response was lost. */
export const adjustmentRejectionIsCertain = (
  error: unknown,
  attempt: 'initial' | 'recovery'
) =>
  attempt === 'initial' &&
  error instanceof ApiError &&
  error.responseValidated &&
  [400, 401, 403, 404, 409, 413, 422, 429].includes(error.httpStatus ?? 0);
