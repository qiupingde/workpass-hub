import type {
  WorkLimitOperation,
  WorkLimitWarning,
} from '../config/hr/work-limits';

export const workLimitIntentEvent = 'workpass:work-limit-intent';
export const workLimitScopeEvent = 'workpass:work-limit-scope';
export const workLimitWarningEvent = 'workpass:work-limit-warning';
export const workLimitExecutedEvent = 'workpass:work-limit-executed';
export interface WorkLimitIdentity {
  userId: string;
  companyId: string;
  generation: number;
}
export interface WorkLimitIntent extends WorkLimitIdentity {
  operation: WorkLimitOperation;
}
export interface WorkLimitWarnings extends WorkLimitIdentity {
  warnings: WorkLimitWarning[];
}
let identity: WorkLimitIdentity = { userId: '', companyId: '', generation: 0 };
export const currentWorkLimitIdentity = () => ({ ...identity });
export function setWorkLimitIdentity(userId: string, companyId: string) {
  if (identity.userId !== userId || identity.companyId !== companyId) {
    identity = { userId, companyId, generation: identity.generation + 1 };
    if (typeof window !== 'undefined')
      window.dispatchEvent(new Event(workLimitScopeEvent));
  }
  return identity.generation;
}
export function clearWorkLimitIdentity(generation: number) {
  if (identity.generation === generation) setWorkLimitIdentity('', '');
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** Capture only the actual request to an allowlisted original endpoint. Errors never supply executable data. */
export function workLimitOperation(
  url: string,
  body: unknown
): { companyId: string; operation: WorkLimitOperation } | null {
  if (!record(body) || typeof body.companyId !== 'string' || !record(body.data))
    return null;
  let action: WorkLimitOperation['action'];
  if (
    url === '/api/hr/command' &&
    ['time.save', 'time.submit', 'time.approve'].includes(String(body.action))
  )
    action = body.action as WorkLimitOperation['action'];
  else if (
    url === '/api/hr/time-batches' &&
    ['unit.save', 'unit.submit'].includes(String(body.action))
  )
    action = ('batch.' + body.action) as WorkLimitOperation['action'];
  else if (url === '/api/hr/attendance' && body.action === 'drafts.create')
    action = 'attendance.drafts.create';
  else return null;
  const {
    idempotencyKey: _key,
    workLimitAuthorization: _auth,
    ...data
  } = body.data;
  // JSON snapshot prevents later form edits from mutating the blocked intent.
  return {
    companyId: body.companyId,
    operation: { action, data: JSON.parse(JSON.stringify(data)) },
  };
}
export function isWorkLimitReason(data: unknown): boolean {
  return (
    record(data) &&
    ['work_limit_exceeded', 'work_limit_source_changed'].includes(
      String(data.reasonCode)
    )
  );
}
export function presentWorkLimitIntent(
  operation: WorkLimitOperation,
  companyId: string,
  captured = currentWorkLimitIdentity()
) {
  if (
    typeof window === 'undefined' ||
    !captured.userId ||
    captured.companyId !== companyId ||
    identity.userId !== captured.userId ||
    identity.companyId !== companyId ||
    identity.generation !== captured.generation
  )
    return false;
  window.dispatchEvent(
    new CustomEvent<WorkLimitIntent>(workLimitIntentEvent, {
      detail: { ...captured, operation },
    })
  );
  return true;
}
export function originalWorkLimitRequest(operation: WorkLimitOperation) {
  const action = operation.action;
  if (action === 'attendance.drafts.create')
    return { url: '/api/hr/attendance', action: 'drafts.create' };
  if (action === 'batch.unit.save' || action === 'batch.unit.submit')
    return { url: '/api/hr/time-batches', action: action.slice(6) };
  if (['time.save', 'time.submit', 'time.approve'].includes(action))
    return { url: '/api/hr/command', action };
  throw new Error('Unsupported original work-limit action');
}

export function currentWorkLimitGeneration(
  captured: WorkLimitIdentity,
  companyId: string
) {
  return (
    !!captured.userId &&
    captured.companyId === companyId &&
    identity.userId === captured.userId &&
    identity.companyId === companyId &&
    identity.generation === captured.generation
  );
}
/** Display-only receipt warnings. Never accepted as an operation or authorization. */
export function safeWorkLimitWarnings(value: unknown): WorkLimitWarning[] {
  // Server permits at most 64 changes × 6 rules; leave bounded headroom.
  if (!Array.isArray(value) || value.length > 512) return [];
  return value.filter(
    (r): r is WorkLimitWarning =>
      record(r) &&
      typeof r.personId === 'string' &&
      ['day', 'week', 'month'].includes(String(r.window)) &&
      ['work_minutes', 'overtime_minutes'].includes(String(r.metric)) &&
      typeof r.startDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(r.startDate) &&
      typeof r.endDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(r.endDate) &&
      [
        'maxMinutes',
        'previousMinutes',
        'proposedMinutes',
        'overByMinutes',
      ].every(
        (k) =>
          typeof r[k] === 'number' && Number.isSafeInteger(r[k]) && r[k] >= 0
      )
  );
}
export function notifyWorkLimitSuccess(
  value: unknown,
  companyId: string,
  captured: WorkLimitIdentity,
  operation: WorkLimitOperation,
  authorized: boolean
) {
  if (
    typeof window === 'undefined' ||
    !currentWorkLimitGeneration(captured, companyId) ||
    !record(value) ||
    value.outcome === 'blocked'
  )
    return;
  const warnings = safeWorkLimitWarnings(value.workLimitWarnings);
  if (warnings.length)
    window.dispatchEvent(
      new CustomEvent<WorkLimitWarnings>(workLimitWarningEvent, {
        detail: { ...captured, warnings },
      })
    );
  if (authorized)
    window.dispatchEvent(
      new CustomEvent<WorkLimitIntent>(workLimitExecutedEvent, {
        detail: { ...captured, operation },
      })
    );
}
