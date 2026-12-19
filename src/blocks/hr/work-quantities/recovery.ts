import { ApiError } from '@/lib/api-client';

export const quantityRecoveryPrefix = 'workpass-quantity-pending:';
export const quantityRecoveryUserPrefix = (userId: string) =>
  quantityRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export const quantityActions = [
  'adjustmentPolicy.save',
  'adjustmentPolicy.publish',
  'adjustmentPolicy.deactivate',
  'allowancePolicy.save',
  'allowancePolicy.publish',
  'allowancePolicy.deactivate',
  'statement.create',
  'statement.confirm',
  'statement.cancel',
  'statement.replace',
] as const;
export interface QuantityPending {
  companyId: string;
  action: (typeof quantityActions)[number];
  data: Record<string, unknown> & { idempotencyKey: string };
}
export function validQuantityPending(
  value: unknown,
  companyId: string
): value is QuantityPending {
  if (!value || typeof value !== 'object') return false;
  const v = value as QuantityPending;
  return (
    v.companyId === companyId &&
    quantityActions.includes(v.action) &&
    !!v.data &&
    typeof v.data === 'object' &&
    !Array.isArray(v.data) &&
    typeof v.data.idempotencyKey === 'string' &&
    v.data.idempotencyKey.length >= 8 &&
    v.data.idempotencyKey.length <= 120
  );
}
export function quantityRejectionIsCertain(
  error: unknown,
  firstAttempt = true
) {
  return (
    firstAttempt &&
    error instanceof ApiError &&
    error.responseValidated &&
    [400, 401, 403, 404, 409, 413, 422, 429].includes(error.httpStatus ?? 0)
  );
}
export function quantityResult(
  value: unknown
): value is { id: string; version: number } {
  if (!value || typeof value !== 'object') return false;
  const v = value as { id: unknown; version: unknown };
  return (
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    Number.isInteger(v.version) &&
    Number(v.version) > 0
  );
}

/** Capture the exact JSON body once; later editor mutations must never alter retries. */
export function snapshotQuantityPending(
  companyId: string,
  action: QuantityPending['action'],
  data: Record<string, unknown>,
  key: string
): QuantityPending {
  const value: unknown = JSON.parse(
    JSON.stringify({
      companyId,
      action,
      data: { ...data, idempotencyKey: key },
    })
  );
  if (!validQuantityPending(value, companyId))
    throw new Error('Invalid quantity recovery request');
  return value;
}
