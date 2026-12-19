/** Convert a human currency amount to integer minor units without floating-point rounding. */
export function toMinorUnits(value: string, currency: string): number | null {
  const raw = value.trim();
  if (
    raw.length > 20 ||
    !/^\d+(?:[.,]\d+)?$/.test(raw) ||
    !/^[A-Z]{3}$/.test(currency)
  )
    return null;
  let digits: number;
  try {
    digits =
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return null;
  }
  const [whole, fraction = ''] = raw.replace(',', '.').split('.');
  if (fraction.length > digits) return null;
  const units =
    BigInt(whole) * 10n ** BigInt(digits) +
    BigInt(fraction.padEnd(digits, '0') || '0');
  return units > 0n && units <= 1_000_000_000n ? Number(units) : null;
}
