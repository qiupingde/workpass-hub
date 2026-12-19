import { hrDictionary } from '@/server/hr/localized-text';
import { z } from 'zod';

import type { AgentEntity, AgentReference } from '@/config/hr/agent-types';
import type { HrContext } from '@/config/hr/types';
import { getWorkspace } from '@/modules/hr/core';
import { getOperations } from '@/modules/hr/operations';

import { agentEntities } from '../agent-catalog';
import { AgentError } from '../agent-provider';
import { type HrLocale } from '../error-localization';

export type Row = { id: string; [key: string]: unknown };

// Older month-based records carry compatibility dates derived from the posting
// month, not evidence of actual coverage. Keep those dates out of agent results.
function unknownPayrollCoverage(entity: string, row: Row) {
  return (
    entity === 'payrolls' &&
    !(
      ((row.settlementKind === 'regular_window' && row.windowId) ||
        row.settlementKind === 'adjustment_payable') &&
      z.iso.date().safeParse(row.actualStartOn).success &&
      z.iso.date().safeParse(row.actualEndOn).success &&
      String(row.actualStartOn) <= String(row.actualEndOn)
    )
  );
}

function agentRecord(entity: string, row: Row): Row {
  if (!unknownPayrollCoverage(entity, row)) return row;
  const { actualStartOn: _start, actualEndOn: _end, ...rest } = row;
  return { ...rest, coverageDateStatus: 'unknown' };
}

export const label = (locale: HrLocale, key: string) =>
  hrDictionary(locale)['hr.assistant.' + key] || key;

export const actionLabel = (locale: HrLocale, action: string) =>
  label(locale, 'action_' + action.replaceAll('.', '_'));

export async function agentSnapshot(
  ctx: HrContext
): Promise<Record<string, unknown>> {
  const [core, operations] = await Promise.all([
    getWorkspace(ctx),
    getOperations(ctx, {
      payrollRepresentation: 'windows_v2',
      settlementRepresentation: 'adjustments_v3',
    }),
  ]);
  return { ...core, ...operations, audit: core.auditLogs };
}

export function rowsFor(
  ctx: HrContext,
  snapshot: Record<string, unknown>,
  entity: string
): Row[] {
  if (!agentEntities(ctx).includes(entity as AgentEntity))
    throw new AgentError('notAllowed', 403);
  return (snapshot[entity] ?? []) as Row[];
}

export const personName = (
  snapshot: Record<string, unknown>,
  personId: unknown
) =>
  ((snapshot.people ?? []) as Row[]).find((p) => p.id === personId)?.fullName;

export const sourceTypes: Record<string, string> = {
  people: 'person',
  applications: 'application',
  tasks: 'task',
  sites: 'site',
  assignments: 'assignment',
  timesheets: 'timesheet',
  advances: 'advance',
  payrolls: 'payroll',
  allocations: 'allocation',
  payments: 'payment',
  records: 'record',
  documents: 'document',
  tags: 'tag',
  members: 'member',
  audit: 'audit',
  timeline: 'timeline',
};

export function referenceFor(
  snapshot: Record<string, unknown>,
  entity: string,
  row: Row
): AgentReference {
  if (entity === 'timeline' && row.sourceType && row.sourceId)
    return {
      type: String(row.sourceType),
      id: String(row.sourceId),
      label: String(row.title || row.eventType),
    };
  return {
    type:
      entity === 'payrolls' && row.windowId
        ? 'payroll_window'
        : sourceTypes[entity] || entity,
    id: row.id,
    label: String(
      row.fullName ||
        row.name ||
        row.title ||
        (personName(snapshot, row.personId) || '') +
          ' ' +
          (row.windowId && !unknownPayrollCoverage(entity, row)
            ? `${row.actualStartOn} – ${row.actualEndOn}`
            : row.period ||
              row.date ||
              row.reference ||
              row.filename ||
              row.id.slice(-8))
    ).trim(),
  };
}

export function queryAgentRecords(
  ctx: HrContext,
  snapshot: Record<string, unknown>,
  raw: unknown
) {
  const q = z
    .object({
      entity: z.enum(Object.keys(sourceTypes) as [string, ...string[]]),
      search: z.string().max(180).default(''),
      personId: z.string().max(100).optional(),
      status: z.string().max(50).optional(),
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      limit: z.number().int().min(1).max(30).default(10),
      offset: z.number().int().min(0).max(100000).default(0),
    })
    .strict()
    .parse(raw);
  if (
    q.personId &&
    !rowsFor(ctx, snapshot, 'people').some((p) => p.id === q.personId)
  )
    throw new AgentError('recordMissing', 404);
  const query = q.search.toLocaleLowerCase().trim();
  const filtered = rowsFor(ctx, snapshot, q.entity).filter((row) => {
    const unknownCoverage = unknownPayrollCoverage(q.entity, row);
    const day = String(
      row.occurredOn ||
        row.paidOn ||
        row.date ||
        row.dueOn ||
        row.submittedOn ||
        ''
    );
    const haystack = JSON.stringify([
      row.fullName,
      row.personnelCode,
      row.passportNumber,
      row.fin,
      row.name,
      row.title,
      row.reference,
      row.period,
      unknownCoverage ? undefined : row.actualStartOn,
      unknownCoverage ? undefined : row.actualEndOn,
      row.postingMonth,
      row.reason,
      row.filename,
      personName(snapshot, row.personId),
    ]).toLocaleLowerCase();
    return (
      (!query || haystack.includes(query)) &&
      (!q.personId || row.personId === q.personId || row.id === q.personId) &&
      (!q.status || row.status === q.status) &&
      (unknownCoverage ||
        !q.from ||
        String(row.actualEndOn ?? day) >= q.from) &&
      (unknownCoverage || !q.to || String(row.actualStartOn ?? day) <= q.to)
    );
  });
  const fields = [
    'id',
    'personId',
    'fullName',
    'personnelCode',
    'nationality',
    'occupation',
    'name',
    'title',
    'siteId',
    'period',
    'settlementKind',
    'coverageDateStatus',
    'actualStartOn',
    'actualEndOn',
    'postingMonth',
    'scheduledPayOn',
    'date',
    'occurredOn',
    'paidOn',
    'dueOn',
    'status',
    'type',
    'kind',
    'reference',
    'filename',
    'ipaExpiry',
    'permitExpiry',
    'amountCents',
    'normalMinutes',
    'otMinutes',
    'grossCents',
    'otherDeductionsCents',
    'allocatedCents',
    'netCents',
    'paidCents',
    'unpaidCents',
    'remainingCents',
    'action',
    'actorName',
    'actorUserId',
    'recordedAt',
    'eventType',
    'category',
    'sourceType',
    'sourceId',
  ];
  const items: Array<Row & { personName: unknown; link: AgentReference }> =
    filtered.slice(q.offset, q.offset + q.limit).map((rawRow) => {
      const row = agentRecord(q.entity, rawRow);
      return {
        ...Object.fromEntries(
          fields.filter((key) => row[key] != null).map((key) => [key, row[key]])
        ),
        id: row.id,
        personName: personName(snapshot, row.personId),
        link: referenceFor(snapshot, q.entity, row),
      };
    });
  return {
    entity: q.entity,
    total: filtered.length,
    offset: q.offset,
    limit: q.limit,
    hasMore: q.offset + items.length < filtered.length,
    ...(q.entity === 'payrolls' && (q.from || q.to)
      ? {
          coverageUnknownCandidates: filtered.filter((row) =>
            unknownPayrollCoverage(q.entity, row)
          ).length,
        }
      : {}),
    items,
  };
}

export function getAgentRecord(
  ctx: HrContext,
  snapshot: Record<string, unknown>,
  raw: unknown
) {
  const q = z
    .object({ entity: z.string().max(50), id: z.string().min(1).max(100) })
    .strict()
    .parse(raw);
  const row = rowsFor(ctx, snapshot, q.entity).find((row) => row.id === q.id);
  if (!row) throw new AgentError('recordMissing', 404);
  // All snapshots were authorized by the existing company/role services.
  const record = Object.fromEntries(
    Object.entries(agentRecord(q.entity, row)).filter(
      ([key]) =>
        !['storageKey', 'snapshotJson', 'beforeJson', 'afterJson'].includes(key)
    )
  );
  return { record, reference: referenceFor(snapshot, q.entity, row) };
}
