import { rosterDisplay } from '../leave-workspace/roster-display-model';

export function entitlementChildMatches(
  account: { id: string; calculationMode?: string },
  child: { accountId: string; calculationMode?: string }
): boolean {
  return (
    child.accountId === account.id &&
    (child.calculationMode === 'roster') ===
      (account.calculationMode === 'roster')
  );
}

/** Validate known representation markers before rendering or enabling operations. */
export function entitlementRepresentationCompatible(
  value: unknown,
  rosterV2: boolean
): boolean {
  if (value === null || typeof value !== 'object') return false;
  let visited = 0;
  const visit = (item: unknown): boolean => {
    if (item === null || typeof item !== 'object') return true;
    if (++visited > 20000) return false;
    if (Array.isArray(item)) return item.every(visit);
    const row = item as Record<string, unknown>;
    if (
      row.calculationMode !== undefined &&
      row.calculationMode !== 'fixed' &&
      !(row.calculationMode === 'roster' && rosterV2)
    )
      return false;
    if (row.calculationMode === 'roster' && 'segments' in row) {
      if (!Array.isArray(row.segments) || !row.segments.length) return false;
      const total = row.segments.reduce(
        (sum: number, segment: unknown) =>
          sum +
          (typeof segment === 'object' &&
          segment !== null &&
          Number.isSafeInteger(
            (segment as Record<string, unknown>).chargeMinutes
          )
            ? Number((segment as Record<string, unknown>).chargeMinutes)
            : NaN),
        0
      );
      if (row.coverageMinutes != null && row.coverageMinutes !== total)
        return false;
      const cap = { selectedFormat: 'roster-v2', roster: { read: true } };
      if (
        !rosterDisplay(
          { ...row, policyId: 'entitlement-proof', durationMinutes: total },
          cap,
          'roster',
          'entitlement-proof'
        )
      )
        return false;
    }
    return Object.values(row).every(visit);
  };
  return visit(value);
}
