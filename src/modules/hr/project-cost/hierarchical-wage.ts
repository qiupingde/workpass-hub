import type { canonicalTimeBreakdownSources } from './canonical-time-evidence';
import type { allocateNormalProjectWage } from './normal-project-wage';

type Detail = ReturnType<typeof canonicalTimeBreakdownSources>[number];
type ProjectWage = Extract<
  ReturnType<typeof allocateNormalProjectWage>,
  { available: true }
>;
type Label = Detail['project'];
type Node = {
  id: string;
  code: string;
  minutes: number;
  amountCents: number;
  labels: Label[];
};

function labels(values: Label[]): Label[] {
  const result: Label[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const key = JSON.stringify(value);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(value);
    }
  }
  return result;
}
function compare(
  a: { code: string; id: string },
  b: { code: string; id: string }
) {
  return a.code < b.code
    ? -1
    : a.code > b.code
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0;
}
/** Distribute a parent's frozen cents among its verified child minute shares. */
function allocate<T extends { id: string; code: string; minutes: number }>(
  total: number,
  children: T[]
): Array<T & { amountCents: number }> {
  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    children.some((c) => !Number.isSafeInteger(c.minutes) || c.minutes <= 0)
  )
    throw Error('cost_invalid_breakdown');
  const denominator = children.reduce((sum, c) => sum + c.minutes, 0);
  if (!Number.isSafeInteger(denominator) || (!denominator && total))
    throw Error('cost_invalid_breakdown');
  if (!denominator) return [];
  const rows = children.map((c) => {
    const numerator = BigInt(total) * BigInt(c.minutes);
    return {
      child: c,
      cents: numerator / BigInt(denominator),
      remainder: numerator % BigInt(denominator),
    };
  });
  let left = BigInt(total) - rows.reduce((sum, c) => sum + c.cents, 0n);
  const order = [...rows].sort((a, b) =>
    a.remainder !== b.remainder
      ? a.remainder > b.remainder
        ? -1
        : 1
      : compare(a.child, b.child)
  );
  for (const row of order) {
    if (left === 0n) break;
    row.cents += 1n;
    left -= 1n;
  }
  if (left !== 0n) throw Error('cost_allocation_invariant');
  return rows
    .sort((a, b) => compare(a.child, b.child))
    .map(({ cents, child }) => ({
      ...child,
      amountCents: Number(cents),
    }));
}
function childNodes(
  rows: Detail[],
  selector: (row: Detail) => Label
): Array<Node & { rows: Detail[] }> {
  const groups = new Map<string, Detail[]>();
  for (const row of rows) {
    const part = selector(row);
    const list = groups.get(part.id) ?? [];
    list.push(row);
    groups.set(part.id, list);
  }
  return [...groups].map(([id, entries]) => {
    const variants = labels(entries.map(selector)),
      codes = new Set(variants.map((v) => v.code));
    if (codes.size !== 1) throw Error('cost_ambiguous_hierarchy_code');
    return {
      id,
      code: variants[0]!.code,
      minutes: entries.reduce((sum, row) => sum + row.minutes, 0),
      amountCents: 0,
      labels: variants,
      rows: entries,
    };
  });
}
/**
 * Nested snapshot for one wage line and one person. Project cents are fixed by
 * the caller's project-first rule; each lower level independently apportions
 * its parent's cents by exact minutes, ties by saved code then identifier.
 */
export function projectWageHierarchy(wage: ProjectWage, details: Detail[]) {
  if (!wage.available || details.length > 10000)
    throw Error('cost_invalid_breakdown');
  const projectIds = new Set(wage.projects.map((p) => p.projectId));
  if (
    projectIds.size !== wage.projects.length ||
    details.some((d) => !projectIds.has(d.project.id))
  )
    throw Error('cost_invalid_breakdown');
  const byProject = new Map<string, Detail[]>();
  for (const row of details) {
    const entries = byProject.get(row.project.id) ?? [];
    entries.push(row);
    byProject.set(row.project.id, entries);
  }
  return wage.projects.map((project) => {
    const projectRows = byProject.get(project.projectId) ?? [];
    if (
      !projectRows.length ||
      projectRows.some((row) => row.project.code !== project.projectCode) ||
      projectRows.reduce((sum, row) => sum + row.minutes, 0) !== project.minutes
    )
      throw Error('cost_invalid_breakdown');
    const groupNodes = childNodes(projectRows, (row) => row.group);
    const groups = allocate(project.amountCents, groupNodes).map((group) => {
      const jobNodes = childNodes(group.rows, (row) => row.job);
      const jobs = allocate(group.amountCents, jobNodes).map((job) => {
        const days = new Map<string, number>();
        for (const row of job.rows)
          days.set(
            row.actualDate,
            (days.get(row.actualDate) ?? 0) + row.minutes
          );
        const dates = allocate(
          job.amountCents,
          [...days].map(([date, minutes]) => ({
            id: date,
            code: date,
            minutes,
          }))
        ).map(({ id, minutes, amountCents }) => ({
          date: id,
          minutes,
          amountCents,
        }));
        return {
          id: job.id,
          code: job.code,
          labels: job.labels,
          minutes: job.minutes,
          amountCents: job.amountCents,
          dates,
        };
      });
      return {
        id: group.id,
        code: group.code,
        labels: group.labels,
        minutes: group.minutes,
        amountCents: group.amountCents,
        jobs,
      };
    });
    return {
      projectId: project.projectId,
      projectCode: project.projectCode,
      labels: labels(projectRows.map((row) => row.project)),
      minutes: project.minutes,
      amountCents: project.amountCents,
      groups,
    };
  });
}
