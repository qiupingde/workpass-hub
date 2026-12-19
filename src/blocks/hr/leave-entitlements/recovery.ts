import { ApiError } from '@/lib/api-client';

export const entitlementRecoveryPrefix = 'workpass-entitlement-pending:';
export const entitlementRecoveryUserPrefix = (userId: string) =>
  entitlementRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export const entitlementActions = [
  'grant.confirm',
  'grant.reverse',
  'accrual.apply',
  'maintenance.apply',
  'legacyTransfer.confirm',
  'revocation.request',
  'revocation.review',
  'revocation.cancel',
  'policy.save',
  'policy.publish',
  'leave.submit',
  'entitlement.adjust',
] as const;
export interface EntitlementPending {
  companyId: string;
  action: (typeof entitlementActions)[number];
  format?: 'roster-v2';
  sessionId?: string;
  data: Record<string, unknown> & { idempotencyKey: string };
}
export const adjustmentRecoveryAllowed = (
  request: EntitlementPending,
  sessionId: string | undefined,
  canAdjustLegacy: boolean
) =>
  request.action !== 'entitlement.adjust' ||
  (canAdjustLegacy && !!sessionId && request.sessionId === sessionId);
export function validEntitlementPending(
  v: unknown,
  companyId: string
): v is EntitlementPending {
  if (!v || typeof v !== 'object') return false;
  const p = v as EntitlementPending;
  return (
    p.companyId === companyId &&
    entitlementActions.includes(p.action) &&
    (p.action !== 'entitlement.adjust' ||
      (typeof p.sessionId === 'string' && p.sessionId.length > 0)) &&
    (p.format === undefined || p.format === 'roster-v2') &&
    !!p.data &&
    typeof p.data === 'object' &&
    !Array.isArray(p.data) &&
    typeof p.data.idempotencyKey === 'string' &&
    p.data.idempotencyKey.length >= 8 &&
    p.data.idempotencyKey.length <= 120
  );
}
/** A later rejection says nothing about a previous request whose response was lost. */
export const entitlementRejectionIsCertain = (
  e: unknown,
  attempt: 'initial' | 'recovery' = 'initial'
) =>
  attempt === 'initial' &&
  e instanceof ApiError &&
  e.responseValidated &&
  [400, 401, 403, 404, 409, 413, 422, 429].includes(e.httpStatus ?? 0);
export function entitlementResult(
  v: unknown,
  action: EntitlementPending['action']
): v is { id: string; version?: number } {
  if (!v || typeof v !== 'object') return false;
  const r = v as { id: unknown; version?: unknown };
  return (
    typeof r.id === 'string' &&
    !!r.id &&
    (((action.startsWith('policy.') ||
      action === 'leave.submit' ||
      action === 'entitlement.adjust') &&
      r.version === undefined) ||
      (Number.isInteger(r.version) && Number(r.version) > 0))
  );
}
export function snapshotEntitlementPending(
  companyId: string,
  action: EntitlementPending['action'],
  data: Record<string, unknown>,
  key: string,
  format?: 'roster-v2',
  sessionId?: string
): EntitlementPending {
  const result: unknown = JSON.parse(
    JSON.stringify({
      companyId,
      action,
      ...(action === 'entitlement.adjust' ? { sessionId } : {}),
      ...(format ? { format } : {}),
      data: { ...data, idempotencyKey: key },
    })
  );
  if (!validEntitlementPending(result, companyId))
    throw Error('Invalid entitlement command');
  return result;
}
