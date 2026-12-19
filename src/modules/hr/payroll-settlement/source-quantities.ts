import type { HrContext } from '@/config/hr/types';
import type {
  WorkQuantityPreview,
  WorkQuantitySources,
} from '@/config/hr/work-quantities';

import { buildQuantityPreview } from '../work-quantities/preview';
import { loadQuantitySources } from '../work-quantities/source-data';
import { addDay, HrError, stable } from './shared';
import type { loadPayrollSourceData } from './source-data';

export type QuantityData = Awaited<ReturnType<typeof loadQuantitySources>>;
/** Derive exact smaller C3B periods from one collected month; never issue one query per source row. */
function subset(
  p: QuantityData,
  startOn: string,
  endOn: string,
  previousBusinessDay = false
): QuantityData {
  const inside = (d: string) => d >= startOn && d <= endOn;
  const richStart =
      previousBusinessDay && startOn > '2000-01-01'
        ? addDay(startOn, -1)
        : startOn,
    richInside = (d: string) => d >= richStart && d <= endOn;
  const calcRows = p.calcRows.filter((c) => richInside(c.businessDate)),
    calcIds = new Set(calcRows.map((c) => c.id));
  const linkRows = p.linkRows.filter(
      (l) => l.calculationId !== null && calcIds.has(l.calculationId)
    ),
    linked = new Set(linkRows.map((l) => l.timesheetId));
  const canonical = new Set(
    p.sourceState.canonical
      .filter((t) => p.times.some((r) => r.id === t.id && inside(r.date)))
      .map((t) => t.id)
  );
  const evidenceIds = new Set(
    p.eventBusinessDates
      .filter((e) => richInside(e.businessDate))
      .map((e) => e.id)
  );
  const dayIds = new Set(
    p.sourceDayDates.filter((e) => richInside(e.businessDate)).map((e) => e.id)
  );
  const richDays = p.sources.richDays.filter((d) => richInside(d.businessDate));
  const sources: WorkQuantitySources = {
    period: { startOn, endOn },
    days: p.sources.days.filter((d) => inside(d.date)),
    richDays,
    sessions: p.sources.sessions.filter((s) => richInside(s.businessDate)),
    reasonCodes: [...new Set(richDays.flatMap((r) => r.reasonCodes))],
  };
  return {
    ...p,
    input: { personId: p.input.personId, startOn, endOn },
    sources,
    calcRows,
    linkRows,
    times: p.times.filter((t) => canonical.has(t.id) || linked.has(t.id)),
    sourceState: {
      ...p.sourceState,
      canonical: p.sourceState.canonical.filter((t) => canonical.has(t.id)),
      linked: p.sourceState.linked.filter((t) => linked.has(t.id)),
      calculations: p.sourceState.calculations.filter((c) => calcIds.has(c.id)),
      links: p.sourceState.links.filter((l) =>
        linkRows.some((r) => r.id === l.id)
      ),
      evidence: p.sourceState.evidence.filter((e) => evidenceIds.has(e.id)),
      days: p.sourceState.days.filter((d) => dayIds.has(d.id)),
      sources,
    },
  };
}
export async function loadPayrollQuantities(
  ctx: HrContext,
  base: Awaited<ReturnType<typeof loadPayrollSourceData>>
) {
  const needs =
    base.policies.some(
      (p) => JSON.parse(p.definitionJson).timeBasis !== 'canonical'
    ) || base.statements.length > 0;
  if (!needs)
    return {
      data: null,
      statements: [] as Array<{
        row: (typeof base.statements)[number];
        preview: WorkQuantityPreview;
      }>,
      guards: () => [],
    };
  if (
    base.statements.some(
      (s) =>
        s.startOn > base.period.endOn ||
        s.endOn <
          (base.period.startOn === '2000-01-01'
            ? base.period.startOn
            : addDay(base.period.startOn, -1))
    )
  )
    throw new HrError(
      'Select confirmed payroll quantity statements for this employee.',
      409
    );
  const startOn = [
      base.period.startOn,
      ...base.statements.map((s) => s.startOn),
    ].sort()[0]!,
    endOn = [base.period.endOn, ...base.statements.map((s) => s.endOn)]
      .sort()
      .at(-1)!;
  const union = await loadQuantitySources(
    ctx,
    {
      personId: base.person.id,
      startOn: base.period.startOn,
      endOn: base.period.endOn,
    },
    { includePreviousBusinessDay: true, payrollUnion: { startOn, endOn } }
  );
  const data = subset(union, base.period.startOn, base.period.endOn, true);
  const result: Array<{
    row: (typeof base.statements)[number];
    preview: WorkQuantityPreview;
  }> = [];
  for (const row of base.statements) {
    const p = subset(union, row.startOn, row.endOn);
    const storedMode = JSON.parse(row.sourceJson).mode;
    if (
      storedMode !== undefined &&
      storedMode !== 'all' &&
      storedMode !== 'allowance_only'
    )
      throw new HrError(
        'A confirmed payroll quantity source changed. Reconfirm the quantity statement before continuing.',
        409
      );
    if (storedMode === 'allowance_only')
      p.input = { ...p.input, mode: 'allowance_only' };
    const fresh = buildQuantityPreview(ctx, p).preview,
      saved = JSON.parse(row.resultJson) as WorkQuantityPreview;
    if (
      fresh.sourceFingerprint !== row.sourceFingerprint ||
      saved.sourceFingerprint !== row.sourceFingerprint ||
      fresh.status !== 'ready' ||
      stable(fresh.adjustments) !== stable(saved.adjustments) ||
      stable(fresh.allowances) !== stable(saved.allowances)
    )
      throw new HrError(
        'A confirmed payroll quantity source changed. Reconfirm the quantity statement before continuing.',
        409
      );
    result.push({ row, preview: saved });
  }
  return { data, statements: result, guards: () => union.guards() };
}
