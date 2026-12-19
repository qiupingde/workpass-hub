import { z } from 'zod';

const integer = z.number().int().nonnegative().max(100_000_000);
const label = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    code: z.string().min(1),
    name: z.string().min(1),
    nameTranslations: z.record(z.string(), z.string()),
  })
  .strict();
const date = z
  .object({ date: z.iso.date(), minutes: integer, amountCents: integer })
  .strict();
const job = z
  .object({
    id: z.string().min(1),
    code: z.string().min(1),
    labels: z.array(label).min(1).max(1000),
    minutes: integer,
    amountCents: integer,
    dates: z.array(date).min(1).max(200),
  })
  .strict();
const group = z
  .object({
    id: z.string().min(1),
    code: z.string().min(1),
    labels: z.array(label).min(1).max(1000),
    minutes: integer,
    amountCents: integer,
    jobs: z.array(job).min(1).max(10000),
  })
  .strict();
export const projectWageHierarchySchema = z
  .array(
    z
      .object({
        projectId: z.string().min(1),
        projectCode: z.string().min(1),
        labels: z.array(label).min(1).max(1000),
        minutes: integer,
        amountCents: integer,
        groups: z.array(group).min(1).max(10000),
      })
      .strict()
  )
  .max(10000);
type Hierarchy = z.infer<typeof projectWageHierarchySchema>;
type Wage =
  | { available: false }
  | {
      available: true;
      projects: Array<{
        projectId: string;
        projectCode: string;
        minutes: number;
        amountCents: number;
      }>;
    };
function unique(values: string[]) {
  return new Set(values).size === values.length;
}
function sum<T>(rows: T[], select: (v: T) => number) {
  return rows.reduce((n, row) => n + select(row), 0);
}
function namesMatch(
  labels: Array<{ id: string; code: string }>,
  id: string,
  code: string
) {
  return labels.every((v) => v.id === id && v.code === code);
}
/** Reject partial, duplicate or contradictory server hierarchies before display. */
export function validateProjectWageHierarchy(
  wage: Wage,
  hierarchy: Hierarchy | null,
  sourceDates: string[]
): boolean {
  if (!wage.available) return hierarchy === null;
  if (
    !hierarchy ||
    hierarchy.length !== wage.projects.length ||
    !unique(hierarchy.map((p) => p.projectId))
  )
    return false;
  const dates = new Set(sourceDates);
  const projects = new Map(wage.projects.map((item) => [item.projectId, item]));
  if (projects.size !== wage.projects.length) return false;
  return hierarchy.every((p) => {
    const expected = projects.get(p.projectId);
    if (
      !expected ||
      p.projectCode !== expected.projectCode ||
      p.minutes !== expected.minutes ||
      p.amountCents !== expected.amountCents ||
      !namesMatch(p.labels, p.projectId, p.projectCode) ||
      !unique(p.groups.map((g) => g.id)) ||
      sum(p.groups, (g) => g.minutes) !== p.minutes ||
      sum(p.groups, (g) => g.amountCents) !== p.amountCents
    )
      return false;
    return p.groups.every(
      (g) =>
        g.minutes > 0 &&
        namesMatch(g.labels, g.id, g.code) &&
        unique(g.jobs.map((j) => j.id)) &&
        sum(g.jobs, (j) => j.minutes) === g.minutes &&
        sum(g.jobs, (j) => j.amountCents) === g.amountCents &&
        g.jobs.every(
          (j) =>
            j.minutes > 0 &&
            namesMatch(j.labels, j.id, j.code) &&
            unique(j.dates.map((v) => v.date)) &&
            j.dates.every((v) => v.minutes > 0 && dates.has(v.date)) &&
            sum(j.dates, (v) => v.minutes) === j.minutes &&
            sum(j.dates, (v) => v.amountCents) === j.amountCents
        )
    );
  });
}
