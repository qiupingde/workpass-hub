import { type NotificationKind } from '@/config/hr/notification-types';
import type { HrContext } from '@/config/hr/types';
import { getWorkspace, singaporeToday } from '@/modules/hr/core';
import { getOperations } from '@/modules/hr/operations';
import { collectDeadlines, daysUntil } from '@/lib/hr-deadlines';

import { current, hash, rules } from './shared';

export type Candidate = {
  kind: NotificationKind;
  sourceType: string;
  sourceId: string;
  personId: string | null;
  severity: 'important' | 'normal';
  data: {
    name?: string;
    date?: string;
    status?: string;
    period?: string;
    calculationMode?: 'roster';
  };
};

export async function notificationCandidates(
  input: HrContext
): Promise<Candidate[]> {
  const ctx = await current(input);
  const [w, ops, settings] = await Promise.all([
    getWorkspace(ctx, { timeline: 'none', audit: false }),
    getOperations(ctx, {
      payrollRepresentation: 'windows_v2',
      settlementRepresentation: 'adjustments_v3',
    }),
    rules(ctx),
  ]);
  const config = new Map(settings.map((x) => [x.kind, x.data]));
  const can = (p: string) => ctx.permissions.includes(p);
  const people = new Map(w.people.map((x) => [x.id, x.fullName]));
  const today = singaporeToday();
  const result: Candidate[] = [];
  if (can('application.read'))
    for (const row of collectDeadlines(
      w.people,
      w.applications,
      w.records,
      w.documents
    ))
      if (
        daysUntil(row.date, today) <=
        (config.get('expiry')!.expiryWindowDays ?? 30)
      )
        result.push({
          kind: 'expiry',
          sourceType: row.source.type,
          sourceId: row.source.id,
          personId: row.personId,
          severity:
            daysUntil(row.date, today) <= config.get('expiry')!.importantDays
              ? 'important'
              : 'normal',
          data: {
            name: people.get(row.personId),
            date: row.date,
            status: row.kind,
          },
        });
  for (const row of ops.timesheets)
    if (
      (can('time.approve') && row.status === 'submitted') ||
      (ctx.role === 'foreman' && ['rejected', 'draft'].includes(row.status))
    )
      result.push({
        kind: 'time',
        sourceType: 'timesheet',
        sourceId: row.id,
        personId: row.personId,
        severity: row.status === 'rejected' ? 'important' : 'normal',
        data: {
          name: people.get(row.personId),
          date: row.date,
          status: row.status,
        },
      });
  if (can('finance.read'))
    for (const row of ops.payrolls)
      if (row.status === 'approved' && row.unpaidCents > 0)
        result.push({
          kind: 'payroll',
          sourceType: row.windowId ? 'payroll_window' : 'payroll',
          sourceId: row.id,
          personId: row.personId,
          severity: 'important',
          data: {
            name: people.get(row.personId),
            date: row.windowId
              ? `${row.actualStartOn} – ${row.actualEndOn}`
              : row.period,
            status: 'unpaid',
            ...(row.windowId ? { period: row.period } : {}),
          },
        });
  for (const row of w.tasks)
    if (
      ['todo', 'doing'].includes(row.status) &&
      (!row.assigneeUserId ||
        row.assigneeUserId === ctx.userId ||
        ctx.role === 'admin') &&
      row.dueOn
    )
      result.push({
        kind: 'task',
        sourceType: 'task',
        sourceId: row.id,
        personId: row.personId,
        severity: row.dueOn <= today ? 'important' : 'normal',
        data: {
          name: people.get(row.personId),
          date: row.dueOn,
          status: row.status,
        },
      });
  return result.filter((x) => config.get(x.kind)!.enabled);
}

export const eventKey = (x: Candidate) =>
  hash(
    JSON.stringify([
      x.kind,
      x.sourceType,
      x.sourceId,
      x.data.date,
      x.data.status,
      x.severity,
    ])
  );
