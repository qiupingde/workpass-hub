/**
 * Candidate allocation arithmetic only. This does not reserve, post, export,
 * or authorize any payment. Callers must validate account ownership, approval,
 * rule versions, currency, outstanding amounts and concurrency independently.
 */
export type PaymentSplitLine = {
  key: string;
  method: 'bank' | 'cash' | 'cheque';
  beneficiaryId?: string;
  basisPoints: number;
  /** Lower value wins an equal fractional remainder. Unique within a rule. */
  remainderPriority: number;
};
export type PaymentSplitRule = {
  startsOn: string;
  endsOn?: string;
  lines: readonly PaymentSplitLine[];
};
const MAX_CENTS = 100_000_000;
function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
function invalid(): never {
  throw new Error('Invalid payroll payment split rule or amount.');
}

/** Largest-remainder allocation in integer minor units, with explicit tie order. */
export function previewPaymentSplit(
  amountCents: number,
  paymentOn: string,
  rule: PaymentSplitRule
) {
  if (
    !Number.isSafeInteger(amountCents) ||
    amountCents < 1 ||
    amountCents > MAX_CENTS ||
    !date(paymentOn) ||
    !rule ||
    !date(rule.startsOn) ||
    (rule.endsOn !== undefined &&
      (!date(rule.endsOn) || rule.endsOn < rule.startsOn)) ||
    paymentOn < rule.startsOn ||
    (rule.endsOn !== undefined && paymentOn > rule.endsOn) ||
    !Array.isArray(rule.lines) ||
    rule.lines.length < 1 ||
    rule.lines.length > 4
  )
    invalid();
  const keys = new Set<string>(),
    priorities = new Set<number>(),
    banks = new Set<string>(),
    methods = new Set<string>();
  let points = 0;
  for (const line of rule.lines) {
    if (
      !line ||
      typeof line.key !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(line.key) ||
      keys.has(line.key) ||
      !['bank', 'cash', 'cheque'].includes(line.method) ||
      !Number.isInteger(line.basisPoints) ||
      line.basisPoints < 1 ||
      line.basisPoints > 10000 ||
      !Number.isInteger(line.remainderPriority) ||
      line.remainderPriority < 0 ||
      line.remainderPriority > 3 ||
      priorities.has(line.remainderPriority)
    )
      invalid();
    if (line.method === 'bank') {
      if (
        typeof line.beneficiaryId !== 'string' ||
        !line.beneficiaryId.trim() ||
        line.beneficiaryId !== line.beneficiaryId.trim() ||
        line.beneficiaryId.length > 100 ||
        banks.has(line.beneficiaryId)
      )
        invalid();
      banks.add(line.beneficiaryId);
    } else {
      if (line.beneficiaryId !== undefined || methods.has(line.method))
        invalid();
      methods.add(line.method);
    }
    keys.add(line.key);
    priorities.add(line.remainderPriority);
    points += line.basisPoints;
  }
  if (points !== 10000 || banks.size > 2) invalid();
  const pieces = rule.lines.map((line) => {
    const exact = BigInt(amountCents) * BigInt(line.basisPoints);
    return { line, cents: Number(exact / 10000n), remainder: exact % 10000n };
  });
  const residual =
    amountCents - pieces.reduce((sum, item) => sum + item.cents, 0);
  const ranked = [...pieces].sort((a, b) =>
    a.remainder === b.remainder
      ? a.line.remainderPriority - b.line.remainderPriority
      : a.remainder > b.remainder
        ? -1
        : 1
  );
  for (let i = 0; i < residual; i++) ranked[i].cents++;
  return pieces.map(({ line, cents }) => ({
    key: line.key,
    method: line.method,
    ...(line.beneficiaryId ? { beneficiaryId: line.beneficiaryId } : {}),
    amountCents: cents,
  }));
}
