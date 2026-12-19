import type { PayrollSettlementFrozenIdentity } from '@/config/hr/payroll-settlement';

import { safeStoredAccountMask } from './hr-account-mask';

/** Display projection only; never changes the immutable approval snapshot. */
export function safePayrollIdentity(
  value: PayrollSettlementFrozenIdentity | null
) {
  if (!value?.beneficiary) return value;
  return {
    ...value,
    beneficiary: {
      ...value.beneficiary,
      accountMasked: safeStoredAccountMask(value.beneficiary.accountMasked),
    },
  };
}

/** Preserve legacy fields while redacting the known embedded beneficiary mask. */
export function safePayrollSnapshotJson(value: string | null) {
  if (!value) return value;
  try {
    const parsed = JSON.parse(value);
    const beneficiary = parsed?.frozenIdentity?.beneficiary;
    if (!beneficiary || typeof beneficiary !== 'object') return value;
    if (typeof beneficiary.accountMasked !== 'string') return null;
    const safe = safeStoredAccountMask(beneficiary.accountMasked);
    if (safe === beneficiary.accountMasked) return value;
    beneficiary.accountMasked = safe;
    return JSON.stringify(parsed);
  } catch {
    return null;
  }
}
