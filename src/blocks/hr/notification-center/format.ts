/** A roster notice must never be rendered by a client using the fixed format. */
export function notificationFormatCompatible(
  value: unknown,
  rosterV2: boolean
) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const items = (value as Record<string, unknown>).items;
  return (
    Array.isArray(items) &&
    items.every((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        return false;
      const record = item as Record<string, unknown>;
      if (
        !record.data ||
        typeof record.data !== 'object' ||
        Array.isArray(record.data)
      )
        return false;
      const mode = (record.data as Record<string, unknown>).calculationMode;
      return (
        mode === undefined ||
        (record.kind === 'leave' && mode === 'roster' && rosterV2)
      );
    })
  );
}
