import assert from 'node:assert/strict';
import test from 'node:test';

import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAdjustmentStep,
  WorkQuantityAllowanceDefinition,
  WorkQuantityBuckets,
  WorkQuantityPolicy,
  WorkQuantitySources,
} from '../src/config/hr/work-quantities';
import {
  calculateWorkQuantities,
  evaluatePolicyExamples,
  parseAdjustmentDefinition,
  parseAllowanceDefinition,
  validatePolicyExamples,
} from '../src/modules/hr/work-quantities/math';
import { applyAdjustment } from '../src/modules/hr/work-quantities/math-adjustments';
import {
  addQuantity,
  fraction,
  periodDays,
  scaleQuantity,
} from '../src/modules/hr/work-quantities/math-shared';

const buckets = (
  normal = 480,
  early = 20,
  late = 30,
  ph = 0
): WorkQuantityBuckets => ({
  normal,
  early_ot: early,
  late_ot: late,
  rest_day: 0,
  public_holiday: ph,
});
const metrics = (late = 16) => ({
  buckets: buckets(),
  lateArrivalMinutes: late,
  earlyDepartureMinutes: 0,
});
const step = (
  patch: Partial<WorkQuantityAdjustmentStep> = {}
): WorkQuantityAdjustmentStep => ({
  id: 'late',
  kind: 'segment',
  sourceMetric: 'late_arrival',
  thresholdMinutes: 5,
  excludeThreshold: true,
  segmentMinutes: 10,
  segmentMode: 'completed',
  deductMinutesPerSegment: 15,
  maximumDeductionMinutes: null,
  targetOrder: ['late_ot', 'early_ot'],
  ...patch,
});
const adjustment = (
  patch: Partial<WorkQuantityAdjustmentDefinition> = {}
): WorkQuantityAdjustmentDefinition => ({
  code: 'LATE',
  name: 'Explicit sample rule',
  effectiveFrom: '2026-03-01',
  effectiveUntil: null,
  applicabilityNote: 'Synthetic formula example, not legal advice',
  basis: 'counted',
  steps: [step()],
  examples: [],
  ...patch,
});
const allowance = (
  patch: Partial<WorkQuantityAllowanceDefinition> = {}
): WorkQuantityAllowanceDefinition => ({
  code: 'MEAL',
  name: 'Explicit sample allowance',
  effectiveFrom: '2026-03-01',
  effectiveUntil: null,
  applicabilityNote: 'Synthetic rule',
  measurement: 'canonical_work',
  unit: 'day',
  occurrence: 'calendar_date',
  perSite: false,
  minimumMinutes: 1,
  dayMode: 'whole',
  dailyMinutes: 480,
  fixedPeriod: 'calendar_month',
  proration: 'calendar_days',
  maximumQuantity: null,
  stackingGroup: 'meal',
  allowStacking: false,
  rate: { currency: 'SGD', minorUnits: 1234, per: fraction(1) },
  examples: [],
  ...patch,
});
const policy = <T>(definition: T, id = 'p'): WorkQuantityPolicy<T> => ({
  id,
  key: id,
  revision: 1,
  version: 1,
  status: 'published',
  retiredAt: null,
  deactivatedFrom: null,
  definition,
  createdAt: 0,
  publishedAt: 0,
});
function sources(
  date = '2026-03-01',
  normal = 480,
  ot = 50
): WorkQuantitySources {
  return {
    period: { startOn: date, endOn: date },
    days: [
      {
        date,
        normalMinutes: normal,
        overtimeMinutes: ot,
        timesheetIds: ['t1'],
        sites: [
          {
            siteId: 's1',
            normalMinutes: normal,
            overtimeMinutes: ot,
            timesheetIds: ['t1'],
          },
        ],
      },
    ],
    richDays: [
      {
        businessDate: date,
        calculationId: 'c1',
        actualDates: [date],
        timesheetIds: ['t1'],
        status: 'verified',
        reasonCodes: [],
        raw: metrics(),
        counted: metrics(),
      },
    ],
    sessions: [
      {
        key: 'session1',
        businessDate: date,
        siteId: 's1',
        actualDates: [date],
        timesheetIds: ['t1'],
        approvedMinutes: normal + ot,
      },
    ],
    reasonCodes: [],
  };
}
const run = (
  s: WorkQuantitySources,
  a: WorkQuantityAdjustmentDefinition[] = [],
  l: WorkQuantityAllowanceDefinition[] = []
) =>
  calculateWorkQuantities({
    sources: s,
    adjustmentPolicies: a.map((d, i) => policy(d, `a${i}`)),
    allowancePolicies: l.map((d, i) => policy(d, `l${i}`)),
  });

test('quantity segments preserve canonical input, consume targets in order and retain unapplied minutes', () => {
  const s = sources(),
    original = structuredClone(s),
    result = run(s, [adjustment()]);
  assert.deepEqual(s, original);
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.adjustments[0].remaining, buckets(480, 20, 15));
  assert.equal(result.adjustments[0].deductedMinutes, 15);
  const large = applyAdjustment(
    adjustment({ steps: [step({ deductMinutesPerSegment: 80 })] }),
    metrics(),
    metrics()
  );
  assert.equal(large.deductedMinutes, 50);
  assert.equal(large.unappliedMinutes, 30);
  assert.equal(large.remaining.normal, 480);
});

test('quantity independent enumerating oracle covers threshold and segment boundaries', () => {
  // Count completed/started groups by enumeration rather than reuse floor/ceil or the production helper.
  for (const amount of [0, 1, 4, 5, 6, 9, 10, 11, 14, 15, 16, 24, 25, 26, 59])
    for (const exclude of [false, true])
      for (const mode of ['completed', 'started'] as const)
        for (const cap of [null, 0, 7, 40]) {
          let eligible = 0;
          if (amount > 5)
            for (let m = 1; m <= amount; m++) if (!exclude || m > 5) eligible++;
          let groups = 0;
          for (let start = 1; start <= eligible; start += 10)
            if (mode === 'started' || start + 9 <= eligible) groups++;
          const wanted = Math.min(groups * 15, cap ?? Infinity),
            applied = Math.min(wanted, 50);
          const result = applyAdjustment(
            adjustment({
              steps: [
                step({
                  excludeThreshold: exclude,
                  segmentMode: mode,
                  maximumDeductionMinutes: cap,
                }),
              ],
            }),
            metrics(amount),
            metrics(amount)
          );
          assert.equal(
            result.deductedMinutes,
            applied,
            JSON.stringify({ amount, exclude, mode, cap })
          );
          assert.equal(result.unappliedMinutes, wanted - applied);
          assert.equal(result.remaining.late_ot, Math.max(0, 30 - wanted));
          assert.equal(
            result.remaining.early_ot,
            20 - Math.max(0, applied - 30)
          );
        }
});

test('quantity PH offset is explicit actual credit and does not move or remove PH facts', () => {
  const input = { ...metrics(), buckets: buckets(480, 20, 30, 60) };
  const result = applyAdjustment(
    adjustment({
      steps: [
        step({
          kind: 'offset',
          sourceMetric: 'public_holiday',
          thresholdMinutes: 0,
          segmentMinutes: 1,
          deductMinutesPerSegment: 1,
          targetOrder: ['early_ot', 'late_ot'],
        }),
      ],
    }),
    input,
    input
  );
  assert.equal(result.deductedMinutes, 50);
  assert.equal(result.unappliedMinutes, 10);
  assert.equal(result.remaining.public_holiday, 60);
  assert.equal(input.buckets.public_holiday, 60);
});

test('a stored late offset into normal time blocks calculation instead of deducting twice', () => {
  const s = sources(),
    result = run(s, [
      adjustment({
        steps: [
          step({
            kind: 'offset',
            segmentMinutes: 1,
            deductMinutesPerSegment: 1,
            targetOrder: ['normal', 'late_ot'],
          }),
        ],
      }),
    ]);
  assert.deepEqual(result.adjustments, []);
  assert.deepEqual(
    result.blockers.map((b) => b.code),
    ['quantity_offset_targets_normal']
  );
});

test('quantity raw trigger and counted targets remain distinct', () => {
  const s = sources();
  s.richDays[0].raw!.lateArrivalMinutes = 25;
  s.richDays[0].counted!.lateArrivalMinutes = 10;
  assert.equal(
    run(s, [adjustment({ basis: 'raw' })]).adjustments[0].deductedMinutes,
    30
  );
  assert.equal(
    run(s, [adjustment({ basis: 'counted' })]).adjustments[0].deductedMinutes,
    0
  );
});

test('quantity policy validation forbids ambiguous duplicated credits and implicit offset ratios', () => {
  assert.throws(
    () =>
      parseAdjustmentDefinition(
        adjustment({ steps: [step(), step({ id: 'again' })] })
      ),
    /distinct/
  );
  assert.throws(() =>
    parseAdjustmentDefinition(
      adjustment({ steps: [step({ targetOrder: ['late_ot', 'late_ot'] })] })
    )
  );
  assert.throws(() =>
    parseAdjustmentDefinition(adjustment({ steps: [step({ kind: 'offset' })] }))
  );
  for (const sourceMetric of ['late_arrival', 'early_departure'] as const)
    for (const targetOrder of [['normal'], ['normal', 'late_ot']] as const)
      assert.throws(
        () =>
          parseAdjustmentDefinition(
            adjustment({
              steps: [
                step({
                  kind: 'offset',
                  sourceMetric,
                  segmentMinutes: 1,
                  deductMinutesPerSegment: 1,
                  targetOrder: [...targetOrder],
                }),
              ],
            })
          ),
        /cannot target normal time/
      );
  assert.doesNotThrow(() =>
    parseAdjustmentDefinition(
      adjustment({
        steps: [
          step({
            kind: 'offset',
            segmentMinutes: 1,
            deductMinutesPerSegment: 1,
            targetOrder: ['late_ot', 'early_ot'],
          }),
        ],
      })
    )
  );
  assert.throws(() =>
    parseAdjustmentDefinition(
      adjustment({ applicabilityNote: '', examples: [] }),
      { forPublish: true }
    )
  );
  assert.throws(() =>
    parseAllowanceDefinition(
      allowance({ measurement: 'adjusted_eligible', perSite: true })
    )
  );
  assert.throws(() =>
    parseAllowanceDefinition(
      allowance({
        unit: 'occurrence',
        occurrence: 'attendance_session',
        measurement: 'canonical_overtime',
      })
    )
  );
});

test('quantity gaps and rich-source ambiguities block interpretation but never manufacture zeros', () => {
  const s = sources();
  s.richDays = [];
  s.sessions = [];
  assert.ok(
    run(s, [adjustment()]).blockers.some(
      (x) => x.code === 'quantity_adjustment_source_missing'
    )
  );
  assert.ok(
    run(
      s,
      [],
      [allowance({ unit: 'occurrence', occurrence: 'attendance_session' })]
    ).blockers.some((x) => x.code === 'quantity_session_source_unavailable')
  );
  assert.equal(run(s, [], [allowance()]).allowances[0].quantity.numerator, 1);
  const s2 = sources();
  s2.richDays.push({ ...s2.richDays[0], calculationId: 'c2' });
  assert.ok(
    run(s2, [adjustment()]).blockers.some(
      (x) => x.code === 'quantity_rich_source_ambiguous'
    )
  );
  assert.ok(
    run(sources(), [adjustment(), adjustment({ code: 'OTHER' })]).blockers.some(
      (x) => x.code === 'quantity_adjustment_policy_overlap'
    )
  );
});

test('quantity sixty-four fragments count as one verified real occurrence', () => {
  const s = sources('2026-03-01', 64, 0),
    ids = Array.from({ length: 64 }, (_, i) => `t${i}`);
  s.days[0].timesheetIds = ids;
  s.days[0].sites[0].timesheetIds = ids;
  s.sessions[0].timesheetIds = ids;
  s.sessions[0].approvedMinutes = 64;
  const result = run(
    s,
    [],
    [allowance({ unit: 'occurrence', occurrence: 'attendance_session' })]
  );
  assert.deepEqual(result.blockers, []);
  assert.equal(result.allowances.length, 1);
  assert.deepEqual(result.allowances[0].quantity, fraction(1));
});

test('quantity per-site versus whole-date occurrence and exact hour/day fractions are explicit', () => {
  const s = sources('2026-03-01', 359, 0);
  s.days[0].timesheetIds = ['a', 'b'];
  s.days[0].sites = [
    {
      siteId: 'A',
      normalMinutes: 179,
      overtimeMinutes: 0,
      timesheetIds: ['a'],
    },
    {
      siteId: 'B',
      normalMinutes: 180,
      overtimeMinutes: 0,
      timesheetIds: ['b'],
    },
  ];
  assert.equal(
    run(s, [], [allowance({ unit: 'occurrence' })]).allowances.length,
    1
  );
  assert.equal(
    run(s, [], [allowance({ unit: 'occurrence', perSite: true })]).allowances
      .length,
    2
  );
  assert.deepEqual(
    run(s, [], [allowance({ unit: 'hour' })]).allowances[0].quantity,
    fraction(359, 60)
  );
  assert.deepEqual(
    run(s, [], [allowance({ unit: 'day', dayMode: 'proportional' })])
      .allowances[0].quantity,
    fraction(359, 480)
  );
  assert.equal(run(s, [], [allowance()]).allowances[0].amountMinorUnits, null);
});

function monthSources(): WorkQuantitySources {
  const s = sources();
  s.period.endOn = '2026-03-31';
  const second = sources('2026-03-16').days[0];
  second.timesheetIds = ['t2'];
  second.sites[0].timesheetIds = ['t2'];
  s.days.push(second);
  return s;
}
test('quantity full monthly allowance splits effective rates without issuing two periods', () => {
  const a = allowance({ unit: 'fixed_period', effectiveUntil: '2026-03-15' }),
    b = allowance({
      unit: 'fixed_period',
      effectiveFrom: '2026-03-16',
      rate: { currency: 'SGD', minorUnits: 2200, per: fraction(1) },
    });
  const r = run(monthSources(), [], [a, b]);
  assert.deepEqual(r.blockers, []);
  assert.equal(r.allowances.length, 2);
  assert.deepEqual(
    r.allowances.map((x) => x.quantity),
    [fraction(15, 31), fraction(16, 31)]
  );
  assert.deepEqual(
    addQuantity(r.allowances[0].quantity, r.allowances[1].quantity),
    fraction(1)
  );
  assert.equal(r.allowances[0].occurrenceKey, r.allowances[1].occurrenceKey);
  assert.deepEqual(
    r.allowances.map((x) => x.rate!.minorUnits),
    [1234, 2200]
  );
});

test('quantity monthly cap is allocated proportionally and qualified dates are counted once', () => {
  const a = allowance({
      unit: 'fixed_period',
      effectiveUntil: '2026-03-15',
      maximumQuantity: fraction(1, 2),
    }),
    b = allowance({
      unit: 'fixed_period',
      effectiveFrom: '2026-03-16',
      maximumQuantity: fraction(1, 2),
    });
  const capped = run(monthSources(), [], [a, b]);
  assert.deepEqual(
    capped.allowances.map((x) => x.quantity),
    [fraction(15, 62), fraction(8, 31)]
  );
  const qualified = run(
    monthSources(),
    [],
    [
      { ...a, maximumQuantity: null, proration: 'qualified_days' },
      { ...b, maximumQuantity: null, proration: 'qualified_days' },
    ]
  );
  assert.deepEqual(
    qualified.allowances.map((x) => x.quantity),
    [fraction(1, 31), fraction(1, 31)]
  );
});

test('quantity incomplete months, missing rate coverage and overlapping rates are blocked', () => {
  assert.ok(
    run(sources(), [], [allowance({ unit: 'fixed_period' })]).blockers.some(
      (x) => x.code === 'quantity_fixed_period_requires_complete_month'
    )
  );
  assert.ok(
    run(
      monthSources(),
      [],
      [allowance({ unit: 'fixed_period', effectiveFrom: '2026-03-16' })]
    ).blockers.some((x) => x.code === 'quantity_fixed_rate_coverage_incomplete')
  );
  assert.ok(
    run(sources(), [], [allowance(), allowance()]).blockers.some(
      (x) => x.code === 'quantity_allowance_version_overlap'
    )
  );
});

test('quantity future versions and deactivation dates do not erase an earlier effective rate', () => {
  const s = sources(),
    p1 = policy(allowance({ effectiveUntil: '2026-03-15' }), 'old'),
    p2 = policy(allowance({ effectiveFrom: '2026-03-16' }), 'future');
  p1.retiredAt = 123;
  p1.deactivatedFrom = '2026-03-16';
  const r = calculateWorkQuantities({
    sources: s,
    adjustmentPolicies: [],
    allowancePolicies: [p1, p2],
  });
  assert.deepEqual(r.blockers, []);
  assert.equal(r.allowances[0].policyId, 'old');
});

test('quantity cross-code stacking requires every same-source policy to opt in', () => {
  const a = allowance(),
    b = allowance({ code: 'SECOND', allowStacking: true });
  assert.ok(
    run(sources(), [], [a, b]).blockers.some(
      (x) => x.code === 'quantity_allowance_stacking_conflict'
    )
  );
  assert.deepEqual(
    run(sources(), [], [{ ...a, allowStacking: true }, b]).blockers,
    []
  );
  assert.deepEqual(
    run(sources(), [], [a, { ...b, stackingGroup: 'another' }]).blockers,
    []
  );
});

test('quantity publication examples compare explicit expected values and reject incorrect arithmetic', () => {
  const def = adjustment({
    examples: [
      {
        name: '16 minutes late',
        input: metrics(),
        expectedRemaining: buckets(480, 20, 15),
        expectedDeductedMinutes: 15,
        expectedUnappliedMinutes: 0,
      },
    ],
  });
  assert.deepEqual(validatePolicyExamples('adjustment', def), []);
  def.examples[0].expectedDeductedMinutes = 16;
  assert.equal(validatePolicyExamples('adjustment', def).length, 1);
  const rate = allowance({
    unit: 'hour',
    examples: [
      {
        name: '530 minutes',
        sources: sources(),
        expectedQuantity: fraction(53, 6),
      },
    ],
  });
  assert.deepEqual(validatePolicyExamples('allowance', rate), []);
  const later = allowance({
    unit: 'fixed_period',
    effectiveFrom: '2026-03-16',
    examples: [
      {
        name: 'Formula with a complete sample month',
        sources: monthSources(),
        expectedQuantity: fraction(1),
      },
    ],
  });
  assert.deepEqual(validatePolicyExamples('allowance', later), []);
});

test('quantity integer arithmetic and supported final date do not overflow or loop into year 10000', () => {
  assert.deepEqual(periodDays({ startOn: '9999-12-30', endOn: '9999-12-31' }), [
    '9999-12-30',
    '9999-12-31',
  ]);
  assert.throws(() =>
    periodDays({ startOn: '2026-02-29', endOn: '2026-02-29' })
  );
  assert.deepEqual(
    scaleQuantity(fraction(15, 31), fraction(1, 2), fraction(1)),
    fraction(15, 62)
  );
  assert.throws(() => fraction(Number.MAX_SAFE_INTEGER + 1));
  const s = sources();
  s.days[0].sites[0].normalMinutes = 479;
  assert.throws(() => run(s), /site totals/);
});

test('quantity same-key revisions supersede from their effective date without expiry fallback', () => {
  const old = policy(allowance(), 'v1'),
    future = policy(
      allowance({ effectiveFrom: '2026-03-16', effectiveUntil: '2026-03-20' }),
      'v2'
    );
  old.key = future.key = 'chain';
  future.revision = 2;
  const read = (date: string) =>
    calculateWorkQuantities({
      sources: sources(date),
      adjustmentPolicies: [],
      allowancePolicies: [old, future],
    });
  assert.equal(read('2026-03-01').allowances[0].policyId, 'v1');
  assert.equal(read('2026-03-16').allowances[0].policyId, 'v2');
  assert.equal(read('2026-03-21').allowances.length, 0);
  future.definition.effectiveUntil = null;
  old.definition.unit = future.definition.unit = 'fixed_period';
  const month = calculateWorkQuantities({
    sources: monthSources(),
    adjustmentPolicies: [],
    allowancePolicies: [old, future],
  });
  assert.deepEqual(month.blockers, []);
  assert.deepEqual(
    month.allowances.map((l) => l.quantity),
    [fraction(15, 31), fraction(16, 31)]
  );
});

test('quantity policy test returns explicit actual and expected values without mutating definition', () => {
  const def = allowance({
    unit: 'hour',
    examples: [
      {
        name: 'wrong expectation',
        sources: sources(),
        expectedQuantity: fraction(9),
      },
    ],
  });
  const before = structuredClone(def),
    result = evaluatePolicyExamples('allowance', def);
  assert.equal(result[0].passed, false);
  assert.deepEqual(result[0].expected.quantity, fraction(9));
  assert.deepEqual(result[0].actual.quantity, fraction(53, 6));
  assert.deepEqual(def, before);
});

test('quantity adjusted eligibility uses remaining minutes and requires verified adjustment evidence', () => {
  const rule = allowance({ measurement: 'adjusted_eligible', unit: 'hour' });
  const result = run(sources(), [adjustment()], [rule]);
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.allowances[0].quantity, fraction(515, 60));
  assert.ok(
    run(sources(), [], [rule]).blockers.some(
      (x) => x.code === 'quantity_adjusted_source_unavailable'
    )
  );
});

test('quantity output bound rejects the whole result before an excessive allowance collection escapes', () => {
  const s: WorkQuantitySources = {
    period: { startOn: '2026-03-01', endOn: '2026-03-31' },
    days: [],
    richDays: [],
    sessions: [],
    reasonCodes: [],
  };
  for (let day = 1; day <= 31; day++) {
    const date = `2026-03-${String(day).padStart(2, '0')}`;
    const sites = Array.from({ length: 32 }, (_, site) => ({
      siteId: `s${site}`,
      normalMinutes: 1,
      overtimeMinutes: 0,
      timesheetIds: [`t${day}-${site}`],
    }));
    s.days.push({
      date,
      normalMinutes: 32,
      overtimeMinutes: 0,
      timesheetIds: sites.flatMap((x) => x.timesheetIds),
      sites,
    });
  }
  const r = run(
    s,
    [],
    Array.from({ length: 3 }, (_, i) =>
      allowance({ code: `CODE${i}`, stackingGroup: `group${i}`, perSite: true })
    )
  );
  assert.deepEqual(r.allowances, []);
  assert.ok(
    r.blockers.some((x) => x.code === 'quantity_output_limit_exceeded')
  );
});
