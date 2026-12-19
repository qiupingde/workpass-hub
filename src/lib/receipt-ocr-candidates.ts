/** Untrusted OCR text produces suggestions only; no field is confirmed here. */
export interface ReceiptOcrCandidates {
  dates: string[];
  totals: Array<{ amount: string; currency?: string }>;
  receiptNumbers: string[];
}

const currencyHints = new Set([
  'SGD',
  'USD',
  'MYR',
  'BDT',
  'THB',
  'INR',
  'MMK',
  'CNY',
  'JPY',
  'EUR',
  'GBP',
  'AUD',
]);
const unique = <T>(values: T[], key: (value: T) => string): T[] => {
  const seen = new Set<string>();
  return values
    .filter((value) => {
      const k = key(value);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 10);
};

/** No locale-dependent guesses: ambiguous 1,234 or 1.234 is omitted. */
function amount(raw: string): string | undefined {
  let normalized: string;
  if (/^\d{1,9}(?:\.\d{1,2})?$/.test(raw)) normalized = raw;
  else if (/^\d{1,9},\d{1,2}$/.test(raw)) normalized = raw.replace(',', '.');
  else if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(raw))
    normalized = raw.replaceAll(',', '');
  else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(raw))
    normalized = raw.replaceAll('.', '').replace(',', '.');
  else return undefined;
  const [whole, fraction = ''] = normalized.split('.');
  if (whole.length > 9 || /^0+$/.test(whole + fraction)) return undefined;
  return normalized;
}

function validIsoDay(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Day/month order is accepted only when one number cannot be a month. */
function parseLabeledDate(raw: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw))
    return validIsoDay(raw) ? raw : undefined;
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  if (!parts) return undefined;
  const first = Number(parts[1]),
    second = Number(parts[2]);
  const day =
    first > 12 && second <= 12
      ? first
      : second > 12 && first <= 12
        ? second
        : 0;
  const month =
    first > 12 && second <= 12
      ? second
      : second > 12 && first <= 12
        ? first
        : 0;
  if (!day || !month) return undefined;
  const value = `${parts[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return validIsoDay(value) ? value : undefined;
}

/**
 * Extract only explicitly labelled ISO dates, receipt numbers and totals.
 * A caller must display candidates, require human review and preserve their
 * untrusted origin; never use this as a payment or submission decision.
 * Raw text is neither included in the result nor persisted by this helper.
 */
export function receiptOcrCandidates(text: string): ReceiptOcrCandidates {
  if (typeof text !== 'string' || text.length > 20_000)
    throw new Error('OCR_TEXT_TOO_LONG');
  const dates: string[] = [],
    totals: ReceiptOcrCandidates['totals'] = [],
    receiptNumbers: string[] = [];
  for (const raw of text.split(/\r\n|\r|\n/).slice(0, 300)) {
    const line = raw.trim();
    if (line.length > 200) continue;
    const dateText =
      /^(?:transaction\s+)?date\s*[:#-]\s*(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\s*$/i.exec(
        line
      )?.[1];
    const date = dateText && parseLabeledDate(dateText);
    if (date) dates.push(date);
    const number =
      /^(?:receipt|invoice)\s*(?:no\.?|number|#)\s*[:#-]?\s*([A-Za-z0-9][A-Za-z0-9./-]{0,99})\s*$/i.exec(
        line
      )?.[1];
    if (number) receiptNumbers.push(number);
    const payload =
      /^(?:grand\s+total|total(?:\s+(?:amount|due))?|amount\s+due)\s*[:=]?\s+(.+)$/i
        .exec(line)?.[1]
        ?.trim();
    if (!payload) continue;
    const match = /^(?:([A-Z]{3})\s+)?(\d[\d.,]*)(?:\s+([A-Z]{3}))?$/.exec(
      payload
    );
    if (!match || (match[1] && match[3])) continue;
    const currency = match[1] || match[3];
    if (currency && !currencyHints.has(currency)) continue;
    const parsed = amount(match[2]);
    if (parsed)
      totals.push({ amount: parsed, ...(currency ? { currency } : {}) });
  }
  return {
    dates: unique(dates, (value) => value),
    totals: unique(
      totals,
      (value) => `${value.currency ?? ''}:${value.amount}`
    ),
    receiptNumbers: unique(receiptNumbers, (value) => value),
  };
}
