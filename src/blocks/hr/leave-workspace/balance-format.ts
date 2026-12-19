/** Negotiation is advisory; the server still authorizes every balance read. */
export function balanceFormatCompatible(
  value: unknown,
  personId: string,
  year: number,
  rosterRead: boolean
): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  if (
    data.personId !== personId ||
    data.year !== year ||
    !Array.isArray(data.items) ||
    (data.fundingAccounts !== undefined && !Array.isArray(data.fundingAccounts))
  )
    return false;
  if (
    data.items.some((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
      const row = item as Record<string, unknown>;
      return (
        row.quotaMode !== undefined &&
        (row.quotaMode !== 'unlimited' || row.availableMinutes !== 0)
      );
    })
  )
    return false;
  const rows = [...data.items, ...((data.fundingAccounts ?? []) as unknown[])];
  return rows.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const row = item as Record<string, unknown>;
    return (
      row.personId === personId &&
      (!('year' in row) || row.year === year) &&
      (row.calculationMode === undefined ||
        row.calculationMode === 'fixed' ||
        (row.calculationMode === 'roster' && rosterRead))
    );
  });
}
