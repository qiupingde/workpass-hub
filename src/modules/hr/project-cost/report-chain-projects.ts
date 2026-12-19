import { z } from 'zod';

import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import { HrError } from '../core';

const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const label = z
  .object({
    code: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    nameTranslations: teamTranslationsSchema,
  })
  .strict();
export const candidateProjectSchema = z
  .object({
    id: z.string().min(1).max(100),
    fixed: money,
    normal: money,
    overtime: money,
    timeProjectCode: z.string().min(1).max(64).nullable(),
    fixedLabels: z.array(label).max(50),
    timeLabels: z.array(label).max(50),
  })
  .strict();
type CandidateProject = z.infer<typeof candidateProjectSchema>;
type PageProject = {
  projectId: string;
  fixedCents: number;
  normalCents: number;
  overtimeCents: number;
  timeProjectCode: string | null;
  fixedLabels: {
    code: string;
    name: string;
    nameTranslations: Record<string, string>;
  }[];
  timeLabels: {
    code: string;
    name: string;
    nameTranslations: Record<string, string>;
  }[];
};
const overflow = () => {
  throw new HrError('Project wage candidate exceeds capacity.', 409);
};
function add(a: number, b: number) {
  const value = a + b;
  if (
    !Number.isSafeInteger(a) ||
    a < 0 ||
    !Number.isSafeInteger(b) ||
    b < 0 ||
    !Number.isSafeInteger(value)
  )
    return overflow();
  return value;
}
function labelKey(value: z.infer<typeof label>) {
  return JSON.stringify([
    value.code,
    value.name,
    Object.entries(value.nameTranslations).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    ),
  ]);
}
/** Preserve frozen salary labels and apply the same time-code consistency rule across pages. */
export function mergeCandidateProjects(
  previous: CandidateProject[],
  rows: PageProject[]
): CandidateProject[] {
  const projects = new Map(
    previous.map((p) => [
      p.id,
      { ...p, fixedLabels: [...p.fixedLabels], timeLabels: [...p.timeLabels] },
    ])
  );
  for (const row of rows) {
    const p = projects.get(row.projectId) ?? {
      id: row.projectId,
      fixed: 0,
      normal: 0,
      overtime: 0,
      timeProjectCode: null,
      fixedLabels: [],
      timeLabels: [],
    };
    if (
      row.timeProjectCode &&
      p.timeProjectCode &&
      row.timeProjectCode !== p.timeProjectCode
    )
      throw new HrError('Project codes are inconsistent.', 409);
    if (
      row.timeProjectCode &&
      [...projects.values()].some(
        (other) =>
          other.id !== p.id && other.timeProjectCode === row.timeProjectCode
      )
    )
      throw new HrError('Project codes are inconsistent.', 409);
    p.timeProjectCode ??= row.timeProjectCode;
    if (
      !Array.isArray(row.timeLabels) ||
      (row.timeProjectCode
        ? !row.timeLabels.length
        : row.timeLabels.length > 0) ||
      row.timeLabels.some((item) => item.code !== row.timeProjectCode)
    )
      throw new HrError('Project time labels are inconsistent.', 409);
    p.fixed = add(p.fixed, row.fixedCents);
    p.normal = add(p.normal, row.normalCents);
    p.overtime = add(p.overtime, row.overtimeCents);
    const seen = new Set(p.fixedLabels.map(labelKey));
    for (const raw of row.fixedLabels) {
      const parsed = label.parse(raw);
      const key = labelKey(parsed);
      if (!seen.has(key)) {
        p.fixedLabels.push(parsed);
        seen.add(key);
      }
    }
    const seenTime = new Set(p.timeLabels.map(labelKey));
    for (const raw of row.timeLabels) {
      const parsed = label.parse(raw);
      const key = labelKey(parsed);
      if (!seenTime.has(key)) {
        p.timeLabels.push(parsed);
        seenTime.add(key);
      }
    }
    if (p.fixedLabels.length > 50 || p.timeLabels.length > 50)
      return overflow();
    projects.set(p.id, p);
  }
  if (projects.size > 200) return overflow();
  return [...projects.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => candidateProjectSchema.parse(p));
}

/** Reconcile each kind separately; cross-category errors must not cancel out. */
export function candidateWageTotals(value: {
  fixed: number;
  normal: number;
  overtime: number;
  fixedUnallocated: number;
  normalUnallocated: number;
  overtimeUnallocated: number;
  projects: CandidateProject[];
}) {
  const allocated = value.projects.reduce(
    (sum, project) => ({
      fixed: add(sum.fixed, project.fixed),
      normal: add(sum.normal, project.normal),
      overtime: add(sum.overtime, project.overtime),
    }),
    { fixed: 0, normal: 0, overtime: 0 }
  );
  if (
    add(allocated.fixed, value.fixedUnallocated) !== value.fixed ||
    add(allocated.normal, value.normalUnallocated) !== value.normal ||
    add(allocated.overtime, value.overtimeUnallocated) !== value.overtime
  )
    throw new HrError('Project wage candidate is inconsistent.', 409);
  return {
    fixedAssigned: allocated.fixed,
    normalAssigned: allocated.normal,
    overtimeAssigned: allocated.overtime,
    assigned: add(add(allocated.fixed, allocated.normal), allocated.overtime),
    unallocated: add(
      add(value.fixedUnallocated, value.normalUnallocated),
      value.overtimeUnallocated
    ),
    total: add(add(value.fixed, value.normal), value.overtime),
  };
}
