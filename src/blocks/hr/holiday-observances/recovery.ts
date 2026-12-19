import { ApiError } from '@/lib/api-client';

export const holidayRecoveryPrefix = 'workpass-holiday-pending:';
export const holidayRecoveryUserPrefix = (userId: string) =>
  holidayRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
export const holidayActions = [
  'observance.save',
  'observance.confirm',
  'observance.cancel',
] as const;
export interface HolidayPending {
  companyId: string;
  action: (typeof holidayActions)[number];
  data: Record<string, unknown> & { idempotencyKey: string };
}
export function validHolidayPending(
  v: unknown,
  companyId: string
): v is HolidayPending {
  if (!v || typeof v !== 'object') return false;
  const p = v as HolidayPending;
  return (
    p.companyId === companyId &&
    holidayActions.includes(p.action) &&
    !!p.data &&
    typeof p.data === 'object' &&
    !Array.isArray(p.data) &&
    typeof p.data.idempotencyKey === 'string' &&
    p.data.idempotencyKey.length >= 8 &&
    p.data.idempotencyKey.length <= 120 &&
    JSON.stringify(p).length <= 20000
  );
}
export const holidayRejectionIsCertain = (
  e: unknown,
  attempt: 'initial' | 'recovery' = 'initial'
) =>
  attempt === 'initial' &&
  e instanceof ApiError &&
  e.responseValidated &&
  [400, 401, 403, 404, 409, 413, 422, 429].includes(e.httpStatus ?? 0);
export function holidayResult(
  v: unknown,
  _action?: HolidayPending['action']
): v is { id: string; version: number } {
  if (!v || typeof v !== 'object') return false;
  const r = v as { id: unknown; version: unknown };
  return (
    typeof r.id === 'string' &&
    !!r.id &&
    Number.isInteger(r.version) &&
    Number(r.version) > 0
  );
}
export function snapshotHolidayPending(
  companyId: string,
  action: HolidayPending['action'],
  data: Record<string, unknown>,
  key: string
): HolidayPending {
  const p: unknown = JSON.parse(
    JSON.stringify({
      companyId,
      action,
      data: { ...data, idempotencyKey: key },
    })
  );
  if (!validHolidayPending(p, companyId))
    throw Error('Invalid holiday command');
  return p;
}
