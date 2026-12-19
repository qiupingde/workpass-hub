import { z } from 'zod';

import {
  WORK_LIMIT_BOUNDS,
  type WorkLimitDateWindow,
  type WorkLimitPolicySpec,
  type WorkLimitRule,
  type WorkLimitStage,
  type WorkLimitTimeChange,
  type WorkLimitTimeSnapshot,
  type WorkLimitTimeStatus,
  type WorkLimitWindow,
  type WorkLimitWindowAssessment,
  type WorkLimitWindowDelta,
} from '@/config/hr/work-limits';

const capacities = { day: 1440, week: 10080, month: 44640 } as const;
const stages = {
  save: ['draft', 'submitted', 'approved'],
  submit: ['submitted', 'approved'],
  approve: ['approved'],
} as const;

export const workLimitRuleSchema = z
  .object({
    window: z.enum(['day', 'week', 'month']),
    metric: z.enum(['work_minutes', 'overtime_minutes']),
    maxMinutes: z.number().int().min(0).max(capacities.month),
    mode: z.enum(['warn', 'block']),
  })
  .strict()
  .refine((rule) => rule.maxMinutes <= capacities[rule.window], {
    message: 'The limit cannot exceed the number of minutes in its window',
    path: ['maxMinutes'],
  });

export const workLimitPolicySchema = z
  .object({
    enforcementStage: z.enum(['save', 'submit', 'approve']),
    weekStartsOn: z.number().int().min(0).max(6),
    rules: z.array(workLimitRuleSchema).min(1).max(WORK_LIMIT_BOUNDS.maxRules),
  })
  .strict()
  .refine(
    (policy) =>
      new Set(policy.rules.map((r) => `${r.window}:${r.metric}`)).size ===
      policy.rules.length,
    {
      message: 'Each window and metric can have only one rule',
      path: ['rules'],
    }
  );

/** Normalization makes semantically equal rule order produce equal fingerprints. */
export function parseWorkLimitPolicy(raw: unknown): WorkLimitPolicySpec {
  const policy = workLimitPolicySchema.parse(raw);
  return {
    ...policy,
    rules: policy.rules.sort((a, b) =>
      `${a.window}:${a.metric}`.localeCompare(`${b.window}:${b.metric}`, 'en')
    ),
  };
}

export function countedStatuses(
  stage: WorkLimitStage
): readonly WorkLimitTimeStatus[] {
  if (!Object.hasOwn(stages, stage))
    throw new Error('Invalid enforcement stage');
  return [...stages[stage]];
}

function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01')
    throw new Error('Expected an existing business date in YYYY-MM-DD format');
  const result = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(result.getTime()) ||
    result.toISOString().slice(0, 10) !== value
  )
    throw new Error('Expected an existing business date in YYYY-MM-DD format');
  return result;
}

function dateText(value: Date) {
  const result = value.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || result < '0001-01-01')
    throw new Error('The work-limit window exceeds the supported calendar');
  return result;
}

export function windowFor(
  date: string,
  window: WorkLimitWindow,
  weekStartsOn: number
): WorkLimitDateWindow {
  const start = parseDate(date),
    end = new Date(start);
  if (!Number.isInteger(weekStartsOn) || weekStartsOn < 0 || weekStartsOn > 6)
    throw new Error('Choose an explicit week start from 0 to 6');
  switch (window) {
    case 'day':
      break;
    case 'week':
      start.setUTCDate(
        start.getUTCDate() - ((start.getUTCDay() - weekStartsOn + 7) % 7)
      );
      end.setTime(start.getTime());
      end.setUTCDate(end.getUTCDate() + 6);
      break;
    case 'month':
      start.setUTCDate(1);
      end.setUTCMonth(end.getUTCMonth() + 1, 0);
      break;
    default:
      throw new Error('Invalid work-limit window');
  }
  return { startDate: dateText(start), endDate: dateText(end) };
}

function validateSnapshot(value: WorkLimitTimeSnapshot) {
  if (!value.id || !value.personId)
    throw new Error('A timesheet and person are required');
  parseDate(value.date);
  if (
    !['draft', 'submitted', 'approved', 'rejected', 'void'].includes(
      value.status
    )
  )
    throw new Error('Invalid timesheet status');
  for (const minutes of [value.normalMinutes, value.otMinutes]) {
    if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 1440)
      throw new Error('Timesheet minutes must be whole nonnegative minutes');
  }
  if (value.normalMinutes + value.otMinutes > 1440)
    throw new Error('A canonical timesheet cannot exceed one business day');
}

/**
 * Combine the complete atomic unit before testing any limit. Site is deliberately
 * absent from the key: callers supply one company and read all its sites.
 */
export function makeWindowDeltas(
  rawPolicy: WorkLimitPolicySpec,
  changes: WorkLimitTimeChange[]
): WorkLimitWindowDelta[] {
  const policy = parseWorkLimitPolicy(rawPolicy),
    counted = countedStatuses(policy.enforcementStage),
    targets = new Set<string>(),
    windows = new Map<string, WorkLimitWindowDelta>();
  if (changes.length < 1 || changes.length > WORK_LIMIT_BOUNDS.maxChanges)
    throw new Error(
      `A work-limit unit needs 1 to ${WORK_LIMIT_BOUNDS.maxChanges} changes`
    );
  for (const change of changes) {
    const source = change.after ?? change.before;
    if (!source) throw new Error('A change needs a before or after timesheet');
    if (targets.has(source.id))
      throw new Error('A timesheet may occur only once per unit');
    targets.add(source.id);
    for (const snapshot of [change.before, change.after])
      if (snapshot) validateSnapshot(snapshot);
    if (
      change.before &&
      change.after &&
      (change.before.id !== change.after.id ||
        change.before.personId !== change.after.personId ||
        change.before.date !== change.after.date)
    )
      throw new Error('A timesheet identity, person and date cannot change');
    for (const rule of policy.rules) {
      const bounds = windowFor(source.date, rule.window, policy.weekStartsOn),
        key = JSON.stringify([
          source.personId,
          rule.window,
          rule.metric,
          bounds.startDate,
        ]),
        entry = windows.get(key) ?? {
          ...rule,
          ...bounds,
          personId: source.personId,
          previousContributionMinutes: 0,
          proposedContributionMinutes: 0,
          deltaMinutes: 0,
        };
      const minutes = (snapshot: WorkLimitTimeSnapshot | null | undefined) =>
        snapshot && counted.includes(snapshot.status)
          ? snapshot.otMinutes +
            (rule.metric === 'work_minutes' ? snapshot.normalMinutes : 0)
          : 0;
      entry.previousContributionMinutes += minutes(change.before);
      entry.proposedContributionMinutes += minutes(change.after);
      entry.deltaMinutes =
        entry.proposedContributionMinutes - entry.previousContributionMinutes;
      windows.set(key, entry);
    }
  }
  // Sorting is stable across input order and independent of the host's locale.
  return [...windows.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, value]) => value);
}

export function evaluateWindow(
  rawRule: WorkLimitRule,
  previousMinutes: number,
  deltaMinutes: number
): WorkLimitWindowAssessment {
  // Callers may supply a WindowDelta: its aggregate metadata is not a policy input.
  const rule = workLimitRuleSchema.parse({
    window: rawRule.window,
    metric: rawRule.metric,
    maxMinutes: rawRule.maxMinutes,
    mode: rawRule.mode,
  });
  if (
    !Number.isSafeInteger(previousMinutes) ||
    previousMinutes < 0 ||
    !Number.isSafeInteger(deltaMinutes) ||
    !Number.isSafeInteger(previousMinutes + deltaMinutes) ||
    previousMinutes + deltaMinutes < 0
  )
    throw new Error(
      'A window aggregate must contain nonnegative whole minutes'
    );
  const proposedMinutes = previousMinutes + deltaMinutes,
    overByMinutes = Math.max(0, proposedMinutes - rule.maxMinutes),
    worsening = deltaMinutes > 0;
  return {
    previousMinutes,
    proposedMinutes,
    overByMinutes,
    worsening,
    outcome:
      overByMinutes > 0 && worsening
        ? rule.mode === 'block'
          ? 'blocked'
          : 'warning'
        : 'allowed',
  };
}
