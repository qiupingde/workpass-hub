/** Older servers may omit these fields. Never present a cache fallback as verified data. */
export function projectTimePersonName(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function projectTimePersonIdentityState(
  groups: readonly unknown[],
  stale: readonly unknown[]
) {
  const rows = [...groups, ...stale];
  if (!rows.length) return 'none' as const;
  return rows.every((row) => {
    if (!row || typeof row !== 'object') return false;
    const person = row as Record<string, unknown>;
    return (
      projectTimePersonName(person.personName) !== undefined &&
      typeof person.personnelCode === 'string'
    );
  })
    ? ('current' as const)
    : ('unverified' as const);
}
