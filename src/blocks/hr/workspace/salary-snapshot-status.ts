/** Describe only what the retained submission snapshot actually proves. */
export function salarySnapshotStatus(
  snapshotJson: string | null | undefined,
  recordId: string,
  status?: string
) {
  if (status === 'draft' && !snapshotJson) return 'draft';
  if (!snapshotJson) return 'unavailable';
  try {
    const snapshot = JSON.parse(snapshotJson);
    if (!Array.isArray(snapshot.records)) return 'unavailable';
    const records = snapshot.records.filter(
      (record: any) => record?.kind === 'salary_terms'
    );
    if (records.some((record: any) => record.id === recordId))
      return 'included';
    if (
      records.some((record: any) => typeof record.id !== 'string' || !record.id)
    )
      return 'unavailable';
    return 'notIncluded';
  } catch {
    return 'unavailable';
  }
}

export function salaryRecordCreationSource(
  audits: {
    entityId: string;
    entityType: string;
    action: string;
    beforeJson: string | null;
    recordedAt: number;
  }[],
  recordId: string
) {
  const creation = audits
    .filter(
      (item) =>
        item.entityType === 'record' &&
        item.entityId === recordId &&
        !item.beforeJson &&
        ['record.save', 'ipa.import'].includes(item.action)
    )
    .sort((a, b) => a.recordedAt - b.recordedAt)[0];
  return creation
    ? {
        source: creation.action === 'ipa.import' ? 'ipa' : 'manual',
        recordedAt: creation.recordedAt,
      }
    : null;
}
