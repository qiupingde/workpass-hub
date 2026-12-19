/** Fixed-only clients must not silently reinterpret a newer roster response. */
export function fixedLeavePreviewCompatible(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  if (
    preview.calculationMode !== undefined &&
    preview.calculationMode !== 'fixed'
  )
    return false;
  if (preview.segments !== undefined) {
    if (!Array.isArray(preview.segments)) return false;
    for (const value of preview.segments) {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
      const businessDate = (value as Record<string, unknown>).businessDate;
      if (businessDate !== undefined && businessDate !== null) return false;
    }
  }
  return true;
}
/** Missing calculation is the legacy fixed policy. Unknown modes are not selectable. */
export function fixedLeavePolicyCompatible(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const calculation = (value as Record<string, unknown>).calculation;
  if (calculation === undefined) return true;
  return (
    !!calculation &&
    typeof calculation === 'object' &&
    !Array.isArray(calculation) &&
    (calculation as Record<string, unknown>).mode === 'fixed'
  );
}
