/**
 * Experimental, side-effect-free validation for a future instalment ledger.
 * This is deliberately not wired to a command, projection, or client. A caller
 * must supply a complete, tenant-scoped snapshot and revalidate it atomically.
 */
export type AdvanceCashMovement = {
  id: string;
  companyId: string;
  personId: string;
  advanceId: string;
  currency: string;
  kind: 'advance_disbursement' | 'advance_refund';
  status: 'posted' | 'reversed';
  amountCents: number;
  paidOn: string;
};

export type AdvancePartialSnapshot = {
  companyId: string;
  personId: string;
  advanceId: string;
  currency: string;
  approvedCents: number;
  advanceOn: string;
  reservedCents: number;
  settledCents: number;
  movements: readonly AdvanceCashMovement[];
};

const nonnegative = (value: number) =>
  Number.isSafeInteger(value) && value >= 0;
const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};
const invalid = (message: string): never => {
  throw new Error(message);
};

/**
 * Posted disbursements consume the approved ceiling. Repayment reduces debt,
 * not the approved ceiling. Reversed movements are historical and excluded.
 * All dates have day precision; same-day disbursements precede repayments.
 * Allocations are a current aggregate: their historical ordering and payroll
 * snapshots cannot be checked without additional source and version guards.
 */
export function evaluateAdvancePartial(snapshot: AdvancePartialSnapshot) {
  const { approvedCents, reservedCents, settledCents } = snapshot;
  if (
    !snapshot.companyId ||
    !snapshot.personId ||
    !snapshot.advanceId ||
    !snapshot.currency ||
    !nonnegative(approvedCents) ||
    approvedCents === 0 ||
    !nonnegative(reservedCents) ||
    !nonnegative(settledCents) ||
    !validDate(snapshot.advanceOn) ||
    !Array.isArray(snapshot.movements)
  )
    invalid('Invalid or incomplete advance snapshot.');
  const ids = new Set<string>();
  const ordered: AdvanceCashMovement[] = [];
  for (const m of snapshot.movements) {
    if (
      !m.id ||
      ids.has(m.id) ||
      m.companyId !== snapshot.companyId ||
      m.personId !== snapshot.personId ||
      m.advanceId !== snapshot.advanceId ||
      m.currency !== snapshot.currency ||
      !['advance_disbursement', 'advance_refund'].includes(m.kind) ||
      !['posted', 'reversed'].includes(m.status) ||
      !nonnegative(m.amountCents) ||
      m.amountCents === 0 ||
      !validDate(m.paidOn) ||
      m.paidOn < snapshot.advanceOn
    )
      invalid('Invalid or inconsistent advance cash movement.');
    ids.add(m.id);
    if (m.status === 'posted') ordered.push(m);
  }
  ordered.sort(
    (a, b) =>
      a.paidOn.localeCompare(b.paidOn) ||
      (a.kind === b.kind
        ? a.id.localeCompare(b.id)
        : a.kind === 'advance_disbursement'
          ? -1
          : 1)
  );
  let disbursedCents = 0;
  let refundedCents = 0;
  for (const m of ordered) {
    if (m.kind === 'advance_disbursement') disbursedCents += m.amountCents;
    else refundedCents += m.amountCents;
    if (
      !Number.isSafeInteger(disbursedCents) ||
      !Number.isSafeInteger(refundedCents)
    )
      invalid('Advance cash total exceeds safe integer range.');
    if (disbursedCents > approvedCents)
      invalid('Disbursements exceed the approved amount.');
    if (refundedCents > disbursedCents)
      invalid('A repayment predates sufficient disbursed cash.');
  }
  const allocatedCents = reservedCents + settledCents;
  if (
    !Number.isSafeInteger(allocatedCents) ||
    allocatedCents > disbursedCents - refundedCents
  )
    invalid('Allocations exceed the outstanding disbursed amount.');
  return {
    disbursedCents,
    undisbursedCents: approvedCents - disbursedCents,
    refundedCents,
    reservedCents,
    settledCents,
    outstandingCents: disbursedCents - refundedCents - settledCents,
    availableCents: disbursedCents - refundedCents - allocatedCents,
    status:
      disbursedCents === 0
        ? 'approved'
        : disbursedCents === approvedCents
          ? 'disbursed'
          : 'partially_disbursed',
  } as const;
}
