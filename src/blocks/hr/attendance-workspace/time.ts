export function localDateTime(value: number, timezone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(value))
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Only accept a unique instant for the company-local minute. A DST fold/gap is not silently guessed. */
export function fromLocalDateTime(value: string, timezone: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return Number.NaN;
  const target = Date.parse(value + ':00Z');
  if (!Number.isFinite(target)) return Number.NaN;
  try {
    const offsets = new Set<number>();
    // Sampling both sides of the target finds the offsets around a transition,
    // including half-hour changes and zones east/west of the date line.
    for (let hours = -48; hours <= 48; hours += 3) {
      const probe = target + hours * 3_600_000;
      offsets.add(Date.parse(localDateTime(probe, timezone) + ':00Z') - probe);
    }
    const candidates = [...offsets]
      .map((offset) => target - offset)
      .filter((instant) => localDateTime(instant, timezone) === value);
    return candidates.length === 1 ? candidates[0] : Number.NaN;
  } catch {
    return Number.NaN;
  }
}
