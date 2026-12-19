import { z } from 'zod';

import { validateCanonicalNormalLine } from './canonical-normal-line';
import type { assessCanonicalTimeEvidence } from './canonical-time-evidence';

/**
 * Calculate a single frozen normal-time earning line. The caller must first
 * authenticate and atomically recheck all payroll, time and allocation data.
 * This returns a query-time estimate, not a locked accounting record.
 */
export function allocateNormalProjectWage(input: {
  line: unknown;
  sourceKeys: string[];
  evidence: ReturnType<typeof assessCanonicalTimeEvidence>;
  unallocatedTie: 'first' | 'last';
  isWindow?: boolean;
  basis?: 'normal' | 'overtime';
}) {
  if (!['first', 'last'].includes(input.unallocatedTie))
    throw Error('cost_unallocated_tie_policy_required');
  const validation = validateCanonicalNormalLine(input);
  if (!validation.verified)
    return { available: false as const, reason: validation.reason };
  const line = z
    .object({ amountCents: z.number().int().nonnegative().max(100_000_000) })
    .passthrough()
    .parse(input.line);
  const projects = new Map<
    string,
    { projectId: string; projectCode: string; minutes: number }
  >();
  const codes = new Map<string, string>();
  let unallocatedMinutes = 0;
  for (const row of input.evidence.rows) {
    if (
      !('normalMinutes' in row) ||
      row.unassignedNormalMinutes == null ||
      !row.allocations
    )
      throw Error('cost_incomplete_time_evidence');
    unallocatedMinutes += row.unassignedNormalMinutes;
    for (const part of row.allocations) {
      const prior = projects.get(part.projectId);
      const owner = codes.get(part.projectCode);
      if (
        (prior && prior.projectCode !== part.projectCode) ||
        (owner && owner !== part.projectId)
      )
        throw Error('cost_ambiguous_project_code');
      codes.set(part.projectCode, part.projectId);
      if (prior) prior.minutes += part.normalMinutes;
      else
        projects.set(part.projectId, {
          projectId: part.projectId,
          projectCode: part.projectCode,
          minutes: part.normalMinutes,
        });
    }
  }
  const totalMinutes = [...projects.values()].reduce(
    (n, p) => n + p.minutes,
    unallocatedMinutes
  );
  if (totalMinutes !== validation.normalMinutes)
    throw Error('cost_incomplete_time_evidence');
  if (totalMinutes === 0) {
    if (line.amountCents !== 0) throw Error('cost_zero_allocation_basis');
    return {
      available: true as const,
      frozenCents: 0,
      unallocatedCents: 0,
      unallocatedMinutes: 0,
      projects: [],
    };
  }
  const denominator = BigInt(totalMinutes),
    cents = BigInt(line.amountCents);
  const buckets = [
    ...[...projects.values()].map((project) => ({
      ...project,
      kind: 'project' as const,
    })),
    ...(unallocatedMinutes
      ? [
          {
            kind: 'unallocated' as const,
            projectId: '',
            projectCode: '',
            minutes: unallocatedMinutes,
          },
        ]
      : []),
  ].map((bucket) => {
    const product = cents * BigInt(bucket.minutes);
    return {
      ...bucket,
      cents: product / denominator,
      remainder: product % denominator,
    };
  });
  let left = cents - buckets.reduce((sum, bucket) => sum + bucket.cents, 0n);
  const order = [...buckets].sort((a, b) => {
    if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
    if (a.kind !== b.kind)
      return a.kind === 'unallocated'
        ? input.unallocatedTie === 'first'
          ? -1
          : 1
        : input.unallocatedTie === 'first'
          ? 1
          : -1;
    return a.projectCode < b.projectCode
      ? -1
      : a.projectCode > b.projectCode
        ? 1
        : 0;
  });
  for (const bucket of order) {
    if (left === 0n) break;
    bucket.cents += 1n;
    left -= 1n;
  }
  if (left !== 0n) throw Error('cost_allocation_invariant');
  return {
    available: true as const,
    frozenCents: line.amountCents,
    unallocatedCents: Number(
      buckets.find((bucket) => bucket.kind === 'unallocated')?.cents ?? 0n
    ),
    unallocatedMinutes,
    projects: buckets
      .filter((bucket) => bucket.kind === 'project')
      .map(({ projectId, projectCode, minutes, cents }) => ({
        projectId,
        projectCode,
        minutes,
        amountCents: Number(cents),
      }))
      .sort((a, b) =>
        a.projectCode < b.projectCode
          ? -1
          : a.projectCode > b.projectCode
            ? 1
            : 0
      ),
  };
}
