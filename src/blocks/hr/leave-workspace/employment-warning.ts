export type EmploymentWarningStatus =
  | 'pending'
  | 'clear'
  | 'warning'
  | 'unavailable';

/** A missing/failed check is never treated as a clear result. */
export function canContinueEmploymentWarning(
  status: EmploymentWarningStatus,
  acknowledged: boolean
): boolean {
  return status === 'clear' || (status === 'warning' && acknowledged);
}
