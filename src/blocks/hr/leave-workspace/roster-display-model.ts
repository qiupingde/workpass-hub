export type RosterSegment = {
  date: string;
  businessDate: string;
  startMinute: number;
  endMinute: number;
  chargeMinutes: number;
};
export type RosterDisplay = {
  policyId: string;
  durationMinutes: number;
  segments: RosterSegment[];
};
const validDate = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
/** Presentation guard only; session, tenant and source authorization remain server responsibilities. */
export function rosterDisplay(
  value: unknown,
  capability: unknown,
  policyMode: unknown,
  expectedPolicyId: string
): RosterDisplay | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !capability ||
    typeof capability !== 'object' ||
    policyMode !== 'roster' ||
    !expectedPolicyId
  )
    return null;
  const cap = capability as Record<string, unknown>;
  const permissions = cap.roster;
  if (
    cap.selectedFormat !== 'roster-v2' ||
    !permissions ||
    typeof permissions !== 'object' ||
    (permissions as Record<string, unknown>).read !== true
  )
    return null;
  const preview = value as Record<string, unknown>;
  if (
    preview.calculationMode !== 'roster' ||
    preview.policyId !== expectedPolicyId ||
    !Number.isSafeInteger(preview.durationMinutes) ||
    (preview.durationMinutes as number) <= 0 ||
    !Array.isArray(preview.segments) ||
    preview.segments.length < 1 ||
    preview.segments.length > 256
  )
    return null;
  if (preview.yearBreakdown !== undefined) {
    if (
      !Array.isArray(preview.yearBreakdown) ||
      preview.yearBreakdown.length < 1 ||
      preview.yearBreakdown.length > 2
    )
      return null;
    let total = 0;
    let previousYear = 1999;
    for (const item of preview.yearBreakdown) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const entry = item as Record<string, unknown>;
      if (
        !Number.isSafeInteger(entry.year) ||
        (entry.year as number) <= previousYear ||
        (entry.year as number) > 2199 ||
        !Number.isSafeInteger(entry.chargeMinutes) ||
        (entry.chargeMinutes as number) <= 0 ||
        !Number.isSafeInteger(entry.availableMinutes)
      )
        return null;
      previousYear = entry.year as number;
      total += entry.chargeMinutes as number;
    }
    if (total !== preview.durationMinutes) return null;
  }
  const segments: RosterSegment[] = [];
  for (const item of preview.segments) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const s = item as Record<string, unknown>;
    if (
      !validDate(s.date) ||
      !validDate(s.businessDate) ||
      ![s.startMinute, s.endMinute, s.chargeMinutes].every(Number.isSafeInteger)
    )
      return null;
    const delta =
      (Date.parse(`${s.date}T00:00:00Z`) -
        Date.parse(`${s.businessDate}T00:00:00Z`)) /
      86400000;
    const start = s.startMinute as number,
      end = s.endMinute as number,
      charge = s.chargeMinutes as number;
    if (
      (delta !== 0 && delta !== 1) ||
      start < 0 ||
      end > 1440 ||
      end <= start ||
      charge !== end - start
    )
      return null;
    segments.push({
      date: s.date,
      businessDate: s.businessDate,
      startMinute: start,
      endMinute: end,
      chargeMinutes: charge,
    });
  }
  segments.sort(
    (a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute
  );
  if (
    segments.some(
      (s, i) =>
        i > 0 &&
        segments[i - 1].date === s.date &&
        segments[i - 1].endMinute > s.startMinute
    ) ||
    segments.reduce((n, s) => n + s.chargeMinutes, 0) !==
      preview.durationMinutes
  )
    return null;
  return {
    policyId: expectedPolicyId,
    durationMinutes: preview.durationMinutes as number,
    segments,
  };
}
