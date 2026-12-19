import { HrError } from '../core/context';

/** Unknown evidence is never returned to a client that expects numeric balances. */
export function assertAdvanceCashRepresentation(
  representation: unknown,
  hasUnverifiedCash: boolean
) {
  if (
    representation != null &&
    representation !== '' &&
    representation !== 'verified_v1'
  )
    throw new HrError('Unsupported advance cash representation.', 400);
  if (hasUnverifiedCash && representation !== 'verified_v1')
    throw new HrError('Advance cash evidence requires a newer client.', 409);
}

export function compatibleAdvanceCashRows(
  rows: Array<Record<string, unknown>>,
  representation: unknown
) {
  assertAdvanceCashRepresentation(
    representation,
    rows.some((row) => row.cashEvidenceStatus === 'review_required')
  );
  return representation === 'verified_v1'
    ? rows
    : rows.map(
        ({ cashVerified: _verified, cashEvidenceStatus: _status, ...row }) =>
          row
      );
}
