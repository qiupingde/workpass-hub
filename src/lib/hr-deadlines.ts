import type {
  HrApplication,
  HrDocument,
  HrPerson,
  HrRecord,
} from '@/config/hr/types';

export type Deadline = {
  id: string;
  personId: string;
  kind: string;
  date: string;
  title: string;
  source: {
    type: 'person' | 'application' | 'record' | 'document';
    id: string;
  };
};
export type DeadlineGroup = {
  id: string;
  person: HrPerson;
  items: Deadline[];
  nearest: Deadline;
};
export const daysUntil = (date: string, today: string) =>
  Math.round(
    (Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) /
      86400000
  );

/** Dossier kinds whose end date is a renewal reminder. */
export const RENEWABLE_RECORD_KINDS = [
  'certificate',
  'insurance',
  'security_bond',
  'pcp',
  'contract',
] as const;
const DOCUMENT_DEADLINE_KINDS = [...RENEWABLE_RECORD_KINDS, 'work_permit'];

/** The record a renewal replaces, kept in detailsJson.supersedesRecordId. */
export function supersededRecordId(record: Pick<HrRecord, 'detailsJson'>) {
  try {
    const id = JSON.parse(record.detailsJson || '{}')?.supersedesRecordId;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

/** Ignore cycles so invalid replacement history cannot suppress all deadlines. */
function safelySupersededIds(edges: Map<string, string>): Set<string> {
  const visited = new Set<string>();
  const cyclic = new Set<string>();
  for (const id of edges.keys()) {
    const path: string[] = [];
    const positions = new Map<string, number>();
    let current: string | undefined = id;
    while (current && edges.has(current) && !visited.has(current)) {
      const start = positions.get(current);
      if (start !== undefined) {
        for (const member of path.slice(start)) cyclic.add(member);
        break;
      }
      positions.set(current, path.length);
      path.push(current);
      current = edges.get(current);
    }
    for (const member of path) visited.add(member);
  }
  return new Set(
    [...edges].flatMap(([from, to]) =>
      cyclic.has(from) || cyclic.has(to) ? [] : [to]
    )
  );
}

function safelySupersededRecords(records: HrRecord[]): Set<string> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const edges = new Map<string, string>();
  for (const record of records) {
    const target = byId.get(supersededRecordId(record) ?? '');
    if (
      target &&
      record.endOn &&
      record.companyId === target.companyId &&
      record.personId === target.personId &&
      record.kind === target.kind
    )
      edges.set(record.id, target.id);
  }
  return safelySupersededIds(edges);
}

function safelySupersededDocuments(documents: HrDocument[]): Set<string> {
  const byId = new Map(documents.map((document) => [document.id, document]));
  const edges = new Map<string, string>();
  for (const document of documents) {
    const target = byId.get(document.supersedesId ?? '');
    if (
      target &&
      document.companyId === target.companyId &&
      document.personId === target.personId &&
      document.kind === target.kind &&
      document.applicationId === target.applicationId &&
      document.sourceType === target.sourceType &&
      document.sourceId === target.sourceId
    )
      edges.set(document.id, target.id);
  }
  const replaced = new Set<string>();
  for (const document of documents) {
    if (!document.expiresOn) continue;
    const path = new Set<string>([document.id]);
    let cursor = document.id;
    while (edges.has(cursor)) {
      const previous = edges.get(cursor)!;
      if (path.has(previous)) {
        path.clear();
        break;
      }
      path.add(previous);
      cursor = previous;
    }
    path.delete(document.id);
    for (const id of path) replaced.add(id);
  }
  return replaced;
}

/** A record that may be replaced by a renewal, and has not been yet. */
export const isRenewableRecord = (
  record: Pick<HrRecord, 'id' | 'kind'>,
  records: Pick<HrRecord, 'detailsJson'>[]
) =>
  [...RENEWABLE_RECORD_KINDS, 'passport'].includes(record.kind) &&
  !records.some((r) => supersededRecordId(r) === record.id);

/** A permit counts as issued only by its stage, never by a typed date alone. */
export const isIssuedApplication = (
  a: Pick<HrApplication, 'status' | 'issuedOn'>
) =>
  ['issued', 'card_received'].includes(a.status) ||
  (a.status === 'closed' && !!a.issuedOn);

export function collectDeadlines(
  people: HrPerson[],
  applications: HrApplication[],
  records: HrRecord[],
  documents: HrDocument[] = []
): Deadline[] {
  const active = new Set(
    people
      .filter((p) => !['departed', 'inactive', 'archived'].includes(p.status))
      .map((p) => p.id)
  );
  const rows: Deadline[] = [];
  const later = (a: HrApplication, old?: HrApplication) =>
    !old ||
    (a.issuedOn || '') > (old.issuedOn || '') ||
    (a.issuedOn === old.issuedOn && a.createdAt > old.createdAt);
  // latestIssued suppresses older IPA deadlines; latestExpiry is the newest
  // issued permit with a known expiry, so a newer permit saved without one
  // never silently drops the only Work Permit reminder.
  const latestIssued = new Map<string, HrApplication>();
  const latestExpiry = new Map<string, HrApplication>();
  for (const a of applications)
    if (isIssuedApplication(a)) {
      if (later(a, latestIssued.get(a.personId)))
        latestIssued.set(a.personId, a);
      if (a.permitExpiry && later(a, latestExpiry.get(a.personId)))
        latestExpiry.set(a.personId, a);
    }
  const renewed = safelySupersededRecords(records);
  const replacedDocuments = safelySupersededDocuments(documents);
  const latestBy = <T>(items: T[], date: (item: T) => string | null) =>
    items.reduce<{ item: T; date: string } | null>((best, item) => {
      const value = date(item);
      return value && (!best || value > best.date)
        ? { item, date: value }
        : best;
    }, null);
  for (const p of people) {
    if (!active.has(p.id)) continue;
    // The person field is authoritative; a passport record or uploaded scan
    // only fills in an expiry nobody copied onto the person yet.
    const record = latestBy(
      records.filter(
        (r) =>
          r.personId === p.id && r.kind === 'passport' && !renewed.has(r.id)
      ),
      (r) => r.endOn
    );
    const scan = latestBy(
      documents.filter(
        (d) =>
          d.personId === p.id &&
          d.kind === 'passport' &&
          !replacedDocuments.has(d.id)
      ),
      (d) => d.expiresOn
    );
    const date = p.passportExpiry ?? record?.date ?? scan?.date;
    if (date)
      rows.push({
        id: 'passport:' + p.id,
        personId: p.id,
        kind: 'passport',
        date,
        title: '',
        source: p.passportExpiry
          ? { type: 'person', id: p.id }
          : record
            ? { type: 'record', id: record.item.id }
            : { type: 'document', id: scan!.item.id },
      });
  }
  const permitTracked = new Set<string>();
  for (const a of applications) {
    if (!active.has(a.personId) || ['withdrawn', 'rejected'].includes(a.status))
      continue;
    const issued = isIssuedApplication(a);
    if (issued && a.permitExpiry && latestExpiry.get(a.personId)?.id === a.id) {
      permitTracked.add(a.personId);
      rows.push({
        id: 'wp:' + a.id,
        personId: a.personId,
        kind: 'work_permit',
        date: a.permitExpiry,
        title: '',
        source: { type: 'application', id: a.id },
      });
    }
    // A WP issued from a later application supersedes this older IPA issue-by
    // date; an application created after the issuance (renewal/change) still counts.
    else if (
      !issued &&
      a.status !== 'closed' &&
      a.ipaExpiry &&
      !((latestIssued.get(a.personId)?.createdAt ?? -Infinity) > a.createdAt)
    )
      rows.push({
        id: 'ipa:' + a.id,
        personId: a.personId,
        kind: 'ipa',
        date: a.ipaExpiry,
        title: '',
        source: { type: 'application', id: a.id },
      });
  }
  // Only a document explicitly linked to a dossier record can be deduplicated
  // against it. Two policies of the same kind may cover different risks.
  const covered = new Map<string, { endOn: string }>();
  const recordsById = new Map(records.map((record) => [record.id, record]));
  for (const r of records)
    if (
      active.has(r.personId) &&
      r.endOn &&
      !renewed.has(r.id) &&
      (RENEWABLE_RECORD_KINDS as readonly string[]).includes(r.kind)
    ) {
      covered.set(r.id, { endOn: r.endOn });
      rows.push({
        id: 'record:' + r.id,
        personId: r.personId,
        kind: r.kind,
        date: r.endOn,
        title: r.title,
        source: { type: 'record', id: r.id },
      });
    }
  // An uploaded certificate, policy, bond or contract with an expiry reminds
  // on its own unless a newer version replaced it or an explicitly linked
  // dossier record tracks the same or a later end date.
  for (const d of documents)
    if (
      active.has(d.personId) &&
      d.expiresOn &&
      DOCUMENT_DEADLINE_KINDS.includes(d.kind) &&
      !replacedDocuments.has(d.id) &&
      !(d.kind === 'work_permit' && permitTracked.has(d.personId)) &&
      !(
        d.sourceType === 'record' &&
        d.sourceId &&
        (() => {
          const source = recordsById.get(d.sourceId);
          const record = covered.get(d.sourceId);
          return (
            source != null &&
            source.companyId === d.companyId &&
            source.personId === d.personId &&
            source.kind === d.kind &&
            (renewed.has(source.id) ||
              (record != null && record.endOn >= d.expiresOn))
          );
        })()
      )
    )
      rows.push({
        id: 'document:' + d.id,
        personId: d.personId,
        kind: d.kind,
        date: d.expiresOn,
        title: '',
        source: { type: 'document', id: d.id },
      });
  return rows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );
}

export function groupDeadlines(
  rows: Deadline[],
  people: HrPerson[]
): DeadlineGroup[] {
  const byPerson = new Map(people.map((p) => [p.id, p]));
  const groups = new Map<string, DeadlineGroup>();
  for (const item of rows) {
    const person = byPerson.get(item.personId);
    if (!person) continue;
    const group = groups.get(item.personId);
    if (group) group.items.push(item);
    else
      groups.set(item.personId, {
        id: item.personId,
        person,
        items: [item],
        nearest: item,
      });
  }
  for (const group of groups.values()) {
    group.items.sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
    );
    group.nearest = group.items[0];
  }
  return [...groups.values()].sort(
    (a, b) =>
      a.nearest.date.localeCompare(b.nearest.date) || a.id.localeCompare(b.id)
  );
}
