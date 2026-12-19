import type { LeavePreview } from '@/config/hr/leave-management';

/** Preserve the exact confirmation seen by the user, including legacy aggregate funding. */
export function confirmedManagedLeaveFields(preview: LeavePreview) {
  if (!preview.managed || !preview.canSubmit || !preview.previewFingerprint)
    throw Error('A current leave preview is required.');
  return {
    previewFingerprint: preview.previewFingerprint,
    ...(preview.yearBreakdown ? { yearBreakdownFormat: 'v1' as const } : {}),
  };
}
