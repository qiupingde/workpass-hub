import type { Draft, Receipt } from '@/modules/hr/claims/types';

import { toMinorUnits } from './money';

export type EditableReceipt = {
  receipt: Receipt;
  amount: string;
  fxSource?: string;
  fxTarget?: string;
  fxReference?: string;
  fxConfirmed?: boolean;
};
export function applyReceiptOcrCandidate(
  row: EditableReceipt,
  field: 'date' | 'number' | 'amount',
  value: string
): EditableReceipt {
  return {
    ...row,
    ...(field === 'amount' ? { amount: value } : {}),
    receipt: {
      ...row.receipt,
      ...(field === 'date' ? { occurredOn: value } : {}),
      ...(field === 'number' ? { receiptNumber: value } : {}),
      confirmedFields: false,
    },
  };
}
export function receiptAmount(cents: number, currency: string) {
  const digits =
    new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const value = String(cents).padStart(digits + 1, '0');
  return digits ? `${value.slice(0, -digits)}.${value.slice(-digits)}` : value;
}
export function editedDraft(
  draft: Draft,
  purpose: string,
  rows: EditableReceipt[],
  currency: string
): Draft | null {
  const converted = rows.map(
    ({ receipt, amount, fxSource, fxTarget, fxReference, fxConfirmed }) => {
      const originalCents = toMinorUnits(amount, receipt.originalCurrency);
      if (receipt.entryMode !== 'manual') return null;
      if (receipt.originalCurrency === currency) {
        if (receipt.fx) return null;
        return { ...receipt, originalCents };
      }
      const denominator = toMinorUnits(
        fxSource ?? '',
        receipt.originalCurrency
      );
      const numerator = toMinorUnits(fxTarget ?? '', currency);
      const reference = fxReference?.trim() ?? '';
      if (
        !numerator ||
        !denominator ||
        !fxConfirmed ||
        !reference ||
        reference.length > 160
      )
        return null;
      return {
        ...receipt,
        originalCents,
        fx: { numerator, denominator, reference, confirmed: true },
      };
    }
  );
  if (
    !purpose.trim() ||
    !rows.length ||
    rows.length > 10 ||
    converted.some(
      (r) =>
        !r ||
        !r.occurredOn ||
        !r.merchant.trim() ||
        !r.confirmedFields ||
        r.originalCents === null
    )
  )
    return null;
  const next = {
    ...draft,
    purpose: purpose.trim(),
    receipts: converted as Receipt[],
  };
  delete next.duplicateAcknowledgment;
  return next;
}
