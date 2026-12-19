import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

const id = z.string().trim().min(1).max(300);
const minutes = z.number().int().min(0).max(1440);
const date = z.iso.date();
const name = z
  .object({
    id,
    version: z.number().int().positive(),
    code: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    nameTranslations: z.record(z.string(), z.string()),
  })
  .strict();
const part = z
  .object({
    jobId: id,
    normalMinutes: minutes,
    overtimeMinutes: minutes,
    job: name,
    group: name,
    project: name,
    linkId: id,
    linkVersion: z.number().int().positive(),
  })
  .strict()
  .refine(
    (v) => v.job.id === v.jobId && v.normalMinutes + v.overtimeMinutes > 0
  );
const savedSource = z
  .object({
    id,
    version: z.number().int().positive(),
    personId: id,
    siteId: id,
    date,
    startTime: z.string().nullable(),
    endTime: z.string().nullable(),
    breakMinutes: minutes,
    source: z.string(),
    normalMinutes: minutes,
    overtimeMinutes: minutes,
  })
  .strict();
const current = savedSource
  .extend({ companyId: id, status: z.string() })
  .strict();
const claim = z
  .object({
    componentKey: id,
    sourceKind: z.string(),
    sourceId: id,
    sourceVersion: z.number().int().positive(),
    actualDate: date,
    groupKey: z.string().nullable(),
    wholeAllocationFingerprint: z.string().nullable(),
    snapshot: z.unknown(),
  })
  .passthrough();
const allocation = z
  .object({
    companyId: id,
    timesheetId: id,
    timesheetVersion: z.number().int().positive(),
    revision: z.number().int().positive(),
    status: z.string(),
    sourceJson: z.string(),
    allocationsJson: z.string(),
  })
  .passthrough();

/**
 * Reconciles one selected canonical minute bucket. The returned field names
 * retain the normal-time shape for internal calculation; callers must not
 * expose them as normal minutes for overtime. The caller must independently
 * authenticate the frozen payroll, tenant, complete line sources and current
 * records, and recheck them atomically before using the result. This candidate
 * neither assigns money nor proves the manual split or freezes history.
 */
export function assessCanonicalTimeEvidence(
  raw: unknown,
  basis: 'normal' | 'overtime' = 'normal'
) {
  if (basis !== 'normal' && basis !== 'overtime')
    throw Error('cost_invalid_time_basis');
  const input = z
    .object({
      companyId: id,
      personId: id,
      sourceKeys: z.array(id).min(1).max(1000),
      claims: z.array(z.unknown()).max(10000),
      timesheets: z.array(current).max(1000),
      allocations: z.array(allocation).max(1000),
    })
    .strict()
    .parse(raw);
  if (
    new Set(input.sourceKeys).size !== input.sourceKeys.length ||
    new Set(input.timesheets.map((v) => v.id)).size !==
      input.timesheets.length ||
    new Set(input.allocations.map((v) => v.timesheetId)).size !==
      input.allocations.length
  )
    throw Error('cost_duplicate_evidence');
  const times = new Map(input.timesheets.map((v) => [v.id, v]));
  const allocations = new Map(input.allocations.map((v) => [v.timesheetId, v]));
  const rows = input.sourceKeys.map((key) => {
    const matches = input.claims.filter(
      (v) =>
        !!v &&
        typeof v === 'object' &&
        (v as Record<string, unknown>).componentKey === key
    );
    if (matches.length !== 1) throw Error('cost_missing_frozen_claim');
    const frozen = claim.parse(matches[0]);
    if (frozen.sourceKind !== 'timesheet' || key !== `time:${frozen.sourceId}`)
      throw Error('cost_invalid_frozen_claim');
    if (frozen.groupKey !== null || frozen.wholeAllocationFingerprint !== null)
      return { sourceKey: key, state: 'unsupported_rich_time' as const };
    const snapshot = z
      .object({ date, normal: minutes, overtime: minutes })
      .strict()
      .parse(frozen.snapshot);
    if (snapshot.date !== frozen.actualDate)
      throw Error('cost_invalid_frozen_claim');
    const time = times.get(frozen.sourceId);
    if (
      !time ||
      time.companyId !== input.companyId ||
      time.personId !== input.personId ||
      time.status !== 'approved' ||
      time.version !== frozen.sourceVersion ||
      time.date !== snapshot.date ||
      time.normalMinutes !== snapshot.normal ||
      time.overtimeMinutes !== snapshot.overtime
    )
      return { sourceKey: key, state: 'stale_time' as const };
    const selectedMinutes =
      basis === 'normal' ? snapshot.normal : snapshot.overtime;
    if (selectedMinutes === 0)
      return {
        sourceKey: key,
        state: 'zero_normal' as const,
        normalMinutes: 0,
        assignedNormalMinutes: 0,
        unassignedNormalMinutes: 0,
        allocations: [],
      };
    const row = allocations.get(time.id);
    if (!row)
      return {
        sourceKey: key,
        state: 'unallocated' as const,
        normalMinutes: selectedMinutes,
        assignedNormalMinutes: 0,
        unassignedNormalMinutes: selectedMinutes,
        allocations: [],
      };
    if (
      row.companyId !== input.companyId ||
      row.status !== 'active' ||
      row.timesheetVersion !== time.version
    )
      return { sourceKey: key, state: 'stale_allocation' as const };
    let captured: z.infer<typeof savedSource>, parts: z.infer<typeof part>[];
    try {
      captured = savedSource.parse(JSON.parse(row.sourceJson));
      parts = z.array(part).max(50).parse(JSON.parse(row.allocationsJson));
    } catch {
      throw Error('cost_invalid_allocation_snapshot');
    }
    const { companyId: _companyId, status: _status, ...actual } = time;
    if (!isDeepStrictEqual(captured, actual))
      return { sourceKey: key, state: 'stale_allocation' as const };
    if (new Set(parts.map((p) => p.jobId)).size !== parts.length)
      throw Error('cost_invalid_allocation_snapshot');
    const assignedNormalMinutes = parts.reduce(
        (sum, p) => sum + p.normalMinutes,
        0
      ),
      assignedOvertime = parts.reduce((sum, p) => sum + p.overtimeMinutes, 0);
    if (
      assignedNormalMinutes > snapshot.normal ||
      assignedOvertime > snapshot.overtime
    )
      throw Error('cost_invalid_allocation_snapshot');
    const selectedAssigned =
      basis === 'normal' ? assignedNormalMinutes : assignedOvertime;
    return {
      sourceKey: key,
      state:
        selectedAssigned === selectedMinutes
          ? ('complete' as const)
          : selectedAssigned === 0
            ? ('unallocated' as const)
            : ('partial' as const),
      normalMinutes: selectedMinutes,
      assignedNormalMinutes: selectedAssigned,
      unassignedNormalMinutes: selectedMinutes - selectedAssigned,
      allocations: parts
        .filter(
          (p) => (basis === 'normal' ? p.normalMinutes : p.overtimeMinutes) > 0
        )
        .map((p) => ({
          projectId: p.project.id,
          projectCode: p.project.code,
          groupId: p.group.id,
          jobId: p.jobId,
          normalMinutes:
            basis === 'normal' ? p.normalMinutes : p.overtimeMinutes,
        })),
    };
  });
  return {
    normalMinutesComplete: rows.every(
      (v) => v.state === 'complete' || v.state === 'zero_normal'
    ),
    rows,
  };
}

/** Extract saved hierarchy only after the corresponding minute evidence is verified. */
export function canonicalTimeBreakdownSources(input: {
  evidence: ReturnType<typeof assessCanonicalTimeEvidence>;
  allocations: unknown[];
  dates: Record<string, string>;
  basis: 'normal' | 'overtime';
}) {
  if (input.basis !== 'normal' && input.basis !== 'overtime')
    throw Error('cost_invalid_time_basis');
  const rows = z.array(allocation).max(1000).parse(input.allocations);
  const byTime = new Map(rows.map((row) => [row.timesheetId, row]));
  if (byTime.size !== rows.length) throw Error('cost_duplicate_evidence');
  return input.evidence.rows.flatMap((row) => {
    if (!('normalMinutes' in row) || !row.allocations)
      throw Error('cost_incomplete_time_evidence');
    const actualDate = z.iso.date().parse(input.dates[row.sourceKey]);
    if (!row.allocations.length) return [];
    if (!row.sourceKey.startsWith('time:'))
      throw Error('cost_invalid_frozen_claim');
    const saved = byTime.get(row.sourceKey.slice(5));
    if (!saved) throw Error('cost_invalid_allocation_snapshot');
    const parts = z
      .array(part)
      .max(50)
      .parse(JSON.parse(saved.allocationsJson))
      .filter(
        (p) =>
          (input.basis === 'normal' ? p.normalMinutes : p.overtimeMinutes) > 0
      );
    const simplified = parts.map((p) => ({
      projectId: p.project.id,
      projectCode: p.project.code,
      groupId: p.group.id,
      jobId: p.job.id,
      normalMinutes:
        input.basis === 'normal' ? p.normalMinutes : p.overtimeMinutes,
    }));
    if (!isDeepStrictEqual(simplified, row.allocations))
      throw Error('cost_inconsistent_time_evidence');
    return parts.map((p) => ({
      sourceKey: row.sourceKey,
      actualDate,
      project: p.project,
      group: p.group,
      job: p.job,
      minutes: input.basis === 'normal' ? p.normalMinutes : p.overtimeMinutes,
    }));
  });
}
