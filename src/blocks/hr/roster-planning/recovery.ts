import { ApiError } from '@/lib/api-client';

export const planningRecoveryPrefix = 'workpass-planning-pending:';
export const planningRecoveryUserPrefix = (userId: string) =>
  planningRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export const planningActions = [
  'skill.save',
  'qualification.save',
  'qualification.revoke',
  'profile.save',
  'profile.publish',
  'run.create',
  'run.update',
  'run.generate',
  'run.review',
  'run.publish',
  'run.cancel',
] as const;
export interface PlanningPending {
  companyId: string;
  action: (typeof planningActions)[number];
  data: Record<string, unknown> & { idempotencyKey: string };
}
export function validPlanningPending(
  value: unknown,
  companyId: string
): value is PlanningPending {
  if (!value || typeof value !== 'object') return false;
  const v = value as PlanningPending;
  return (
    v.companyId === companyId &&
    planningActions.includes(v.action) &&
    !!v.data &&
    typeof v.data === 'object' &&
    !Array.isArray(v.data) &&
    typeof v.data.idempotencyKey === 'string' &&
    v.data.idempotencyKey.length >= 8 &&
    v.data.idempotencyKey.length <= 120
  );
}
export function planningRejectionIsCertain(error: unknown) {
  return (
    error instanceof ApiError &&
    error.responseValidated &&
    [400, 401, 403, 404, 409, 413, 422, 429].includes(error.httpStatus ?? 0)
  );
}
export function planningResult(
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
export function snapshotPlanningPending(
  companyId: string,
  action: PlanningPending['action'],
  data: Record<string, unknown>,
  key: string
): PlanningPending {
  const value: unknown = JSON.parse(
    JSON.stringify({
      companyId,
      action,
      data: { ...data, idempotencyKey: key },
    })
  );
  if (!validPlanningPending(value, companyId))
    throw new Error('Invalid planning recovery request');
  return value;
}
