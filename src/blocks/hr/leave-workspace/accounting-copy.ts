/** The same usage counters exist for both models; only quota-backed leave reserves a finite balance. */
export function leavePreviewAccountingKey(quotaMode?: string): string {
  return quotaMode === 'unlimited' ? 'unlimitedUsageNote' : 'reservedOnSubmit';
}
export function leaveBalanceAmountKey(
  quotaMode: string | undefined,
  key: string
): string {
  return quotaMode === 'unlimited' && key === 'reserved'
    ? 'unlimitedPending'
    : key;
}
export function leaveLedgerLabelKey(
  quotaMode: string | undefined,
  kind: string
): string {
  if (
    quotaMode === 'unlimited' &&
    ['reserve', 'release', 'use', 'reverse_used'].includes(kind)
  )
    return 'unlimitedLedgerKind.' + kind;
  return 'ledgerKind.' + kind;
}

export const revocationShowsQuotaRefund = (quotaMode?: string) =>
  quotaMode !== 'unlimited';
export function unlimitedRevocationCopyKey(status: string) {
  return status === 'pending'
    ? 'unlimitedRevocationPending'
    : status === 'approved'
      ? 'unlimitedRevocationApproved'
      : 'unlimitedRevocationStopped';
}
