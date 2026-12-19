import type { Draft } from '@/modules/hr/claims/types';

/** Unlink exactly one reference; leave the file itself intact. */
export function unlinkClaimAttachment(source: Draft, id: string): Draft | null {
  if (
    !id ||
    source.receipts.filter((row) => row.attachmentIds.includes(id)).length !==
      1 ||
    source.receipts
      .flatMap((row) => row.attachmentIds)
      .filter((value) => value === id).length !== 1
  )
    return null;
  const draft = structuredClone(source);
  draft.receipts = draft.receipts.map((row) => ({
    ...row,
    attachmentIds: row.attachmentIds.filter((value) => value !== id),
  }));
  delete draft.duplicateAcknowledgment;
  return draft;
}
