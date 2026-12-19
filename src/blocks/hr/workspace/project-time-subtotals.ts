import type { readProjectTimeQuantities } from '@/modules/hr/project-cost/time-allocation';

type Group = Pick<
  Awaited<ReturnType<typeof readProjectTimeQuantities>>['groups'][number],
  | 'projectId'
  | 'groupId'
  | 'jobId'
  | 'normalMinutes'
  | 'overtimeMinutes'
  | 'labels'
>;
type Label = Group['labels'][number];
export type ProjectTimeSubtotal = {
  level: 'project' | 'group' | 'job';
  ids: string[];
  normalMinutes: number;
  overtimeMinutes: number;
  labels: Label[];
};

/** Group IDs are nested under projects: a shared group never merges projects. */
export function projectTimeSubtotals(groups: Group[]): ProjectTimeSubtotal[] {
  const totals = new Map<string, ProjectTimeSubtotal>();
  for (const group of groups) {
    for (const [level, ids] of [
      ['project', [group.projectId]],
      ['group', [group.projectId, group.groupId]],
      ['job', [group.projectId, group.groupId, group.jobId]],
    ] as const) {
      const key = JSON.stringify(ids);
      const total = totals.get(key) ?? {
        level,
        ids: [...ids],
        normalMinutes: 0,
        overtimeMinutes: 0,
        labels: [],
      };
      total.normalMinutes += group.normalMinutes;
      total.overtimeMinutes += group.overtimeMinutes;
      for (const label of group.labels) {
        const names =
          level === 'project'
            ? [label.project]
            : level === 'group'
              ? [label.project, label.group]
              : [label.project, label.group, label.job];
        if (
          !total.labels.some(
            (old) =>
              JSON.stringify(
                level === 'project'
                  ? [old.project]
                  : level === 'group'
                    ? [old.project, old.group]
                    : [old.project, old.group, old.job]
              ) === JSON.stringify(names)
          )
        )
          total.labels.push(label);
      }
      totals.set(key, total);
    }
  }
  return [...totals.values()].sort((a, b) => {
    for (let i = 0; i < Math.min(a.ids.length, b.ids.length); i++) {
      const comparison = a.ids[i]!.localeCompare(b.ids[i]!);
      if (comparison) return comparison;
    }
    return a.ids.length - b.ids.length;
  });
}
