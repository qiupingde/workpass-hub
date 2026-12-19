/** UI controls for an upload whose response may have been lost. */
export function uploadRecovery(input: {
  pending: boolean;
  uncertain: boolean;
  refreshing: boolean;
  checked: boolean;
  hasFile: boolean;
  canUpload: boolean;
  count: number;
}) {
  return {
    lockFields: input.pending || input.uncertain,
    showForm: input.canUpload && (input.count < 8 || input.uncertain),
    canRetry:
      input.canUpload && input.hasFile && !input.pending && !input.refreshing,
    canDiscard:
      input.uncertain && input.checked && !input.pending && !input.refreshing,
  };
}

/** A successful file upload does not prove that an older server saved metadata. */
export function validProofReceipt(
  value: unknown,
  requestId: string,
  file: Pick<File, 'name' | 'type' | 'size'>
): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as Record<string, unknown>;
  return (
    typeof receipt.id === 'string' &&
    receipt.id.trim().length > 0 &&
    receipt.requestId === requestId &&
    receipt.filename ===
      (file.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180) ||
        'evidence') &&
    receipt.mime === file.type &&
    receipt.size === file.size
  );
}

export function medicalMetadataConfirmed(
  submitted: { date: string; days: string; clinic: string },
  returned?: {
    certificateDate?: string;
    certificateDays?: number;
    clinic?: string;
  } | null
) {
  const date = submitted.date.trim();
  const days = submitted.days.trim();
  const clinic = submitted.clinic.trim();
  return (
    (!date || returned?.certificateDate === date) &&
    (!days || returned?.certificateDays === Number(days)) &&
    (!clinic || returned?.clinic === clinic)
  );
}

/** Contains opaque scope IDs and a flag only; never store medical fields or files. */
export function medicalWarningKey(
  userId: string,
  companyId: string,
  requestId: string
) {
  return `leave-medical-warning:${JSON.stringify([userId, companyId, requestId])}`;
}

export function readMedicalWarning(
  storage: Pick<Storage, 'getItem'>,
  key: string
) {
  try {
    return storage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function writeMedicalWarning(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  key: string,
  value: boolean
) {
  try {
    if (value) storage.setItem(key, '1');
    else storage.removeItem(key);
  } catch {
    // Current page state still warns when browser storage is unavailable.
  }
}
