/**
 * Review-only allocation primitive for a future project cost report.
 * The caller must supply complete, frozen, independently verified source
 * amounts and an approved attribution policy. This does not load payroll,
 * infer project assignments, or publish accounting results.
 */
export interface CandidateCostShare {
  sourceId: string;
  projectId: string;
  projectCode: string;
  exactNumerator: string;
  exactDenominator: string;
}

const LIMIT = 10n ** 80n;
const MAX_ROWS = 1000;

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function fraction(numerator: bigint, denominator: bigint) {
  const divisor = gcd(numerator, denominator);
  const n = numerator / divisor;
  const d = denominator / divisor;
  if (n >= LIMIT || d >= LIMIT) throw new Error('cost_fraction_capacity');
  return { n, d };
}

function parseFraction(numerator: string, denominator: string) {
  if (
    typeof numerator !== 'string' ||
    typeof denominator !== 'string' ||
    !/^(0|[1-9][0-9]{0,79})$/.test(numerator) ||
    !/^[1-9][0-9]{0,79}$/.test(denominator)
  )
    throw new Error('cost_invalid_fraction');
  return fraction(BigInt(numerator), BigInt(denominator));
}

/**
 * Largest-remainder candidate: distribute an already frozen signed amount in
 * proportion to project totals. Equal project remainders use project code;
 * each project's frozen result is then divided across its own sources.
 * Missing attribution and incomplete source totals are rejected, never zeroed.
 * The signed result is an allocation, not a new payroll calculation.
 */
export function allocateCandidateFrozenLine(input: {
  frozenCents: number;
  frozenExactNumerator: string;
  frozenExactDenominator: string;
  shares: CandidateCostShare[];
}) {
  if (!input || !Number.isSafeInteger(input.frozenCents))
    throw new Error('cost_invalid_amount');
  if (
    !Array.isArray(input.shares) ||
    !input.shares.length ||
    input.shares.length > MAX_ROWS
  )
    throw new Error('cost_invalid_sources');
  const expected = parseFraction(
    input.frozenExactNumerator,
    input.frozenExactDenominator
  );
  const seen = new Set<string>();
  const projectCodes = new Map<string, string>();
  const codeOwners = new Map<string, string>();
  let total = { n: 0n, d: 1n };
  const shares = input.shares.map((row) => {
    if (
      !row ||
      typeof row.sourceId !== 'string' ||
      !row.sourceId.trim() ||
      row.sourceId !== row.sourceId.trim() ||
      row.sourceId.length > 300 ||
      typeof row.projectId !== 'string' ||
      !row.projectId.trim() ||
      row.projectId !== row.projectId.trim() ||
      row.projectId.length > 200 ||
      typeof row.projectCode !== 'string' ||
      !row.projectCode.trim() ||
      row.projectCode !== row.projectCode.trim() ||
      row.projectCode.length > 200 ||
      seen.has(row.sourceId)
    )
      throw new Error('cost_invalid_attribution');
    seen.add(row.sourceId);
    if (
      (projectCodes.has(row.projectId) &&
        projectCodes.get(row.projectId) !== row.projectCode) ||
      (codeOwners.has(row.projectCode) &&
        codeOwners.get(row.projectCode) !== row.projectId)
    )
      throw new Error('cost_ambiguous_project_code');
    projectCodes.set(row.projectId, row.projectCode);
    codeOwners.set(row.projectCode, row.projectId);
    const value = parseFraction(row.exactNumerator, row.exactDenominator);
    total = fraction(total.n * value.d + value.n * total.d, total.d * value.d);
    return { ...row, value };
  });
  if (total.n * expected.d !== expected.n * total.d)
    throw new Error('cost_incomplete_sources');
  if (total.n === 0n && input.frozenCents !== 0)
    throw new Error('cost_zero_allocation_basis');
  const absolute = BigInt(Math.abs(input.frozenCents));
  const projects = new Map<
    string,
    { code: string; value: { n: bigint; d: bigint }; sources: typeof shares }
  >();
  for (const row of shares) {
    const project = projects.get(row.projectId) ?? {
      code: row.projectCode,
      value: { n: 0n, d: 1n },
      sources: [],
    };
    project.value = fraction(
      project.value.n * row.value.d + row.value.n * project.value.d,
      project.value.d * row.value.d
    );
    project.sources.push(row);
    projects.set(row.projectId, project);
  }
  function apportion(
    amount: bigint,
    basis: { n: bigint; d: bigint },
    items: Array<{ key: string; value: { n: bigint; d: bigint } }>
  ) {
    if (basis.n === 0n && amount !== 0n)
      throw new Error('cost_zero_allocation_basis');
    const rows = items.map((item) => {
      const numerator = amount * item.value.n * basis.d;
      const denominator = item.value.d * (basis.n || 1n);
      return {
        key: item.key,
        cents: numerator / denominator,
        remainder: numerator % denominator,
        denominator,
      };
    });
    let left = amount - rows.reduce((sum, row) => sum + row.cents, 0n);
    for (const row of [...rows].sort((a, b) => {
      const difference =
        a.remainder * b.denominator - b.remainder * a.denominator;
      return difference > 0n
        ? -1
        : difference < 0n
          ? 1
          : a.key < b.key
            ? -1
            : a.key > b.key
              ? 1
              : 0;
    })) {
      if (!left) break;
      row.cents += 1n;
      left -= 1n;
    }
    if (left !== 0n) throw new Error('cost_allocation_invariant');
    return new Map(rows.map((row) => [row.key, row.cents]));
  }
  const projectAmounts = apportion(
    absolute,
    total,
    [...projects.values()].map((project) => ({
      key: project.code,
      value: project.value,
    }))
  );
  const sourceAmounts = new Map<string, bigint>();
  for (const project of projects.values()) {
    const allocated = apportion(
      projectAmounts.get(project.code)!,
      project.value,
      project.sources.map((row) => ({ key: row.sourceId, value: row.value }))
    );
    for (const [id, cents] of allocated) sourceAmounts.set(id, cents);
  }
  const sign = input.frozenCents < 0 ? -1 : 1;
  return shares.map(({ sourceId, projectId }) => ({
    sourceId,
    projectId,
    allocatedCents: Number(sourceAmounts.get(sourceId)! * BigInt(sign)),
  }));
}
