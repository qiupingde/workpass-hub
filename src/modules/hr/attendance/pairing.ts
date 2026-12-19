export type AttendancePairKind =
  | 'clock_in'
  | 'clock_out'
  | 'break_start'
  | 'break_end';
export interface AttendancePairEvent {
  id: string;
  sessionKey: string;
  kind: AttendancePairKind;
  occurredAt: number;
  siteId: string;
  eligible: boolean;
}
export interface AttendancePairedInterval {
  startAt: number;
  endAt: number;
  eventIds: string[];
}
export type AttendancePairAnomalyCode =
  | 'ambiguous_timestamp'
  | 'duplicate_in'
  | 'duplicate_out'
  | 'orphan_out'
  | 'orphan_break_end'
  | 'nested_break'
  | 'break_without_open'
  | 'out_during_break'
  | 'site_mismatch'
  | 'interval_too_long'
  | 'missing_in'
  | 'missing_out'
  | 'missing_break_end';
export interface AttendancePairedSession {
  sessionKey: string;
  siteId: string;
  startAt: number | null;
  endAt: number | null;
  eventIds: string[];
  workIntervals: AttendancePairedInterval[];
  breakIntervals: AttendancePairedInterval[];
  status: 'open' | 'closed' | 'anomalous';
  anomalies: { code: AttendancePairAnomalyCode; eventIds: string[] }[];
}
export interface AttendancePairingInput {
  events: readonly AttendancePairEvent[];
  maxSessionMs: number;
}
export interface AttendancePairingResult {
  sessions: AttendancePairedSession[];
  heldEventIds: string[];
}

const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Pair an already authorized/effective event view. Authorization, correction
 * approval, current open-session ownership and payroll source locks belong to
 * the service. A device-generated session key is an association, not authority.
 * Every ambiguous group keeps evidence and yields no usable work intervals.
 */
export function pairAttendanceEvents(
  input: AttendancePairingInput
): AttendancePairingResult {
  if (!Number.isSafeInteger(input.maxSessionMs) || input.maxSessionMs <= 0)
    throw new RangeError('Invalid maximum clock session duration');
  if (input.events.length > 10_000)
    throw new RangeError('Too many attendance events');
  const seen = new Set<string>();
  const groups = new Map<string, AttendancePairEvent[]>();
  const heldEventIds: string[] = [];
  for (const event of input.events) {
    if (
      !event.id ||
      !event.sessionKey ||
      !event.siteId ||
      !['clock_in', 'clock_out', 'break_start', 'break_end'].includes(
        event.kind
      ) ||
      !Number.isSafeInteger(event.occurredAt) ||
      event.occurredAt < 0 ||
      typeof event.eligible !== 'boolean'
    )
      throw new RangeError('Invalid attendance pairing event');
    if (seen.has(event.id))
      throw new RangeError('Duplicate attendance event identity');
    seen.add(event.id);
    if (!event.eligible) {
      heldEventIds.push(event.id);
      continue;
    }
    const group = groups.get(event.sessionKey) ?? [];
    group.push(event);
    groups.set(event.sessionKey, group);
  }
  const sorted = [...groups.entries()].map(([key, events]) => ({
    key,
    events: events.sort(
      (a, b) => a.occurredAt - b.occurredAt || compareId(a.id, b.id)
    ),
  }));
  sorted.sort(
    (a, b) =>
      a.events[0].occurredAt - b.events[0].occurredAt || compareId(a.key, b.key)
  );
  const sessions: AttendancePairedSession[] = [];
  for (const { key, events } of sorted) {
    const out: AttendancePairedSession = {
      sessionKey: key,
      siteId: events[0].siteId,
      startAt: null,
      endAt: null,
      eventIds: events.map((e) => e.id),
      workIntervals: [],
      breakIntervals: [],
      status: 'open',
      anomalies: [],
    };
    const add = (code: AttendancePairAnomalyCode, ids: string[]) => {
      const eventIds = [...new Set(ids)].sort();
      if (
        !out.anomalies.some(
          (a) =>
            a.code === code &&
            JSON.stringify(a.eventIds) === JSON.stringify(eventIds)
        )
      )
        out.anomalies.push({ code, eventIds });
    };
    if (new Set(events.map((e) => e.siteId)).size > 1)
      add('site_mismatch', out.eventIds);
    for (let index = 0; index < events.length; ) {
      let last = index + 1;
      while (
        last < events.length &&
        events[last].occurredAt === events[index].occurredAt
      )
        last++;
      if (last - index > 1)
        add(
          'ambiguous_timestamp',
          events.slice(index, last).map((e) => e.id)
        );
      index = last;
    }
    let clockIn: AttendancePairEvent | null = null;
    let clockOut: AttendancePairEvent | null = null;
    let breakStart: AttendancePairEvent | null = null;
    for (const event of events) {
      if (event.kind === 'clock_in') {
        if (clockIn) {
          add('duplicate_in', [clockIn.id, event.id]);
          if (!clockOut) add('missing_out', [clockIn.id, event.id]);
        } else {
          clockIn = event;
          out.startAt = event.occurredAt;
        }
      } else if (event.kind === 'clock_out') {
        if (clockOut) add('duplicate_out', [clockOut.id, event.id]);
        if (!clockIn) {
          add('orphan_out', [event.id]);
          add('missing_in', [event.id]);
        }
        if (breakStart) {
          add('out_during_break', [breakStart.id, event.id]);
          add('missing_break_end', [breakStart.id]);
        }
        if (!clockOut) {
          clockOut = event;
          out.endAt = event.occurredAt;
        }
      } else if (event.kind === 'break_start') {
        if (!clockIn || clockOut) add('break_without_open', [event.id]);
        if (breakStart) add('nested_break', [breakStart.id, event.id]);
        else breakStart = event;
      } else {
        if (!clockIn || clockOut) add('break_without_open', [event.id]);
        if (!breakStart) add('orphan_break_end', [event.id]);
        else {
          if (event.occurredAt > breakStart.occurredAt)
            out.breakIntervals.push({
              startAt: breakStart.occurredAt,
              endAt: event.occurredAt,
              eventIds: [breakStart.id, event.id],
            });
          breakStart = null;
        }
      }
    }
    if (!clockIn && !out.anomalies.some((a) => a.code === 'missing_in'))
      add('missing_in', out.eventIds);
    if (clockIn && clockOut) {
      if (clockOut.occurredAt <= clockIn.occurredAt)
        add('orphan_out', [clockOut.id, clockIn.id]);
      if (clockOut.occurredAt - clockIn.occurredAt > input.maxSessionMs)
        add('interval_too_long', [clockIn.id, clockOut.id]);
      if (!out.anomalies.length) {
        // Work span includes breaks. Downstream unions actual/fixed breaks and
        // subtracts once; returning a pre-deducted span here would double-deduct.
        out.workIntervals.push({
          startAt: clockIn.occurredAt,
          endAt: clockOut.occurredAt,
          eventIds: [...out.eventIds],
        });
        out.status = 'closed';
      }
    }
    if (out.anomalies.length) {
      out.status = 'anomalous';
      out.workIntervals = [];
      out.breakIntervals = [];
    }
    // A legitimate currently open session/break is not fabricated as a completed
    // interval or labeled absent. Query-time overdue evaluation uses server now.
    if (out.status === 'open') out.breakIntervals = [];
    sessions.push(out);
  }
  return { sessions, heldEventIds: heldEventIds.sort() };
}
