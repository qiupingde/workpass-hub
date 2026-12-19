/** Compare only retained facts; a missing value does not prove when it was entered. */
export function contractorSnapshotStatus(
  snapshotJson: string,
  current: unknown,
  field = 'mainContractor'
) {
  try {
    const value: unknown = JSON.parse(snapshotJson);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return 'unknown';
    const application = (value as Record<string, unknown>).application;
    if (
      !application ||
      typeof application !== 'object' ||
      Array.isArray(application)
    )
      return 'unknown';
    const captured = (application as Record<string, unknown>)[field];
    if (captured == null || captured === '') return 'notRetained';
    if (
      typeof captured !== 'string' ||
      (current != null && typeof current !== 'string')
    )
      return 'unknown';
    return captured === (current ?? '') ? 'matches' : 'changed';
  } catch {
    return 'unknown';
  }
}
