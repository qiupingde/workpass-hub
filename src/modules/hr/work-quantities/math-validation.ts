import { z } from 'zod';

import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantitySources,
} from '@/config/hr/work-quantities';
import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import { dateEpoch, periodDays, QUANTITY_BUCKETS } from './math-shared';

const minute = z.number().int().min(0).max(44640);
const id = z.string().min(1).max(100);
const date = z.string().refine((s) => {
  try {
    dateEpoch(s);
    return true;
  } catch {
    return false;
  }
}, 'Invalid quantity date');
const fractionSchema = z
  .object({
    numerator: z.number().int().min(0).max(1_000_000_000),
    denominator: z.number().int().min(1).max(1_000_000),
  })
  .strict();
const buckets = z
  .object({
    normal: minute,
    early_ot: minute,
    late_ot: minute,
    rest_day: minute,
    public_holiday: minute,
  })
  .strict();
const rich = z
  .object({
    buckets,
    lateArrivalMinutes: minute,
    earlyDepartureMinutes: minute,
  })
  .strict();
const period = z
  .object({ startOn: date, endOn: date })
  .strict()
  .refine((p) => {
    try {
      periodDays(p);
      return true;
    } catch {
      return false;
    }
  }, 'Quantity period must contain 1 to 31 days');
const day = z
  .object({
    date,
    normalMinutes: minute,
    overtimeMinutes: minute,
    timesheetIds: z.array(id).max(1000),
    sites: z
      .array(
        z
          .object({
            siteId: id,
            normalMinutes: minute,
            overtimeMinutes: minute,
            timesheetIds: z.array(id).max(1000),
          })
          .strict()
      )
      .max(1000),
  })
  .strict();
const richDay = z
  .object({
    businessDate: date,
    calculationId: id,
    actualDates: z.array(date).min(1).max(3),
    timesheetIds: z.array(id).max(64),
    status: z.enum(['verified', 'unavailable']),
    reasonCodes: z.array(id).max(64),
    raw: rich.nullable(),
    counted: rich.nullable(),
  })
  .strict();
const session = z
  .object({
    key: z.string().min(1).max(512),
    businessDate: date,
    siteId: id,
    actualDates: z.array(date).min(1).max(3),
    timesheetIds: z.array(id).min(1).max(64),
    approvedMinutes: minute,
  })
  .strict();
export const sourcesSchema = z
  .object({
    period,
    days: z.array(day).max(31),
    richDays: z.array(richDay).max(64),
    sessions: z.array(session).max(1000),
    reasonCodes: z.array(id).max(128),
  })
  .strict();
const common = {
  code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/),
  name: z.string().trim().min(1).max(100),
  effectiveFrom: date,
  effectiveUntil: date.nullable(),
  applicabilityNote: z.string().trim().max(2000),
};
const step = z
  .object({
    id,
    kind: z.enum(['segment', 'offset']),
    sourceMetric: z.enum([
      'late_arrival',
      'early_departure',
      'work',
      'overtime',
      'public_holiday',
    ]),
    thresholdMinutes: minute,
    excludeThreshold: z.boolean(),
    segmentMinutes: minute.min(1),
    segmentMode: z.enum(['completed', 'started']),
    deductMinutesPerSegment: minute,
    maximumDeductionMinutes: minute.nullable(),
    targetOrder: z.array(z.enum(QUANTITY_BUCKETS)).min(1).max(5),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (new Set(s.targetOrder).size !== s.targetOrder.length)
      ctx.addIssue({
        code: 'custom',
        message: 'Adjustment targets must be distinct',
      });
    if (
      s.kind === 'offset' &&
      (s.segmentMinutes !== 1 ||
        s.deductMinutesPerSegment !== 1 ||
        s.segmentMode !== 'completed' ||
        !['late_arrival', 'early_departure', 'public_holiday'].includes(
          s.sourceMetric
        ))
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'Offsets use explicit one-to-one late, early departure or actual PH minutes',
      });
  });
const adjustment = z
  .object({
    ...common,
    basis: z.enum(['raw', 'counted']),
    steps: z.array(step).max(5),
    examples: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(100),
            input: rich,
            expectedRemaining: buckets,
            expectedDeductedMinutes: minute,
            expectedUnappliedMinutes: z
              .number()
              .int()
              .min(0)
              .max(10_000_000_000),
          })
          .strict()
      )
      .max(8),
  })
  .strict();
const allowance = z
  .object({
    ...common,
    nameTranslations: teamTranslationsSchema.optional(),
    measurement: z.enum([
      'canonical_work',
      'canonical_overtime',
      'adjusted_eligible',
    ]),
    unit: z.enum(['occurrence', 'day', 'hour', 'fixed_period']),
    occurrence: z.enum(['calendar_date', 'attendance_session']),
    perSite: z.boolean(),
    minimumMinutes: minute,
    dayMode: z.enum(['whole', 'proportional']),
    dailyMinutes: minute.min(1).max(1440),
    fixedPeriod: z.literal('calendar_month'),
    proration: z.enum(['calendar_days', 'qualified_days']),
    maximumQuantity: fractionSchema.nullable(),
    stackingGroup: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/),
    allowStacking: z.boolean(),
    rate: z
      .object({
        currency: z.string().regex(/^[A-Z]{3}$/),
        minorUnits: z.number().int().min(0).max(1_000_000_000),
        per: fractionSchema.refine(
          (q) => q.numerator > 0,
          'Rate basis must be positive'
        ),
      })
      .strict(),
    examples: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(100),
            sources: sourcesSchema,
            expectedQuantity: fractionSchema,
          })
          .strict()
      )
      .max(8),
  })
  .strict();
function publication(
  def: WorkQuantityAdjustmentDefinition | WorkQuantityAllowanceDefinition,
  forPublish: boolean
) {
  if (def.effectiveUntil && def.effectiveUntil < def.effectiveFrom)
    throw new RangeError('Policy effective dates are reversed');
  if (forPublish && (!def.applicabilityNote || !def.examples.length))
    throw new RangeError(
      'Publication requires explicit applicability and expected examples'
    );
}
/**
 * Late/early minutes were never worked, so they are already absent from normal time.
 * Offsetting them against normal would deduct the same minutes twice; an offset may
 * only net lateness against OT or premium buckets.
 */
export function offsetTargetsUnworkedNormal(
  def: Pick<WorkQuantityAdjustmentDefinition, 'steps'>
): boolean {
  return def.steps.some(
    (s) =>
      s.kind === 'offset' &&
      (s.sourceMetric === 'late_arrival' ||
        s.sourceMetric === 'early_departure') &&
      s.targetOrder.includes('normal')
  );
}
export function parseAdjustmentDefinition(
  raw: unknown,
  options: { forPublish?: boolean; stored?: boolean } = {}
): WorkQuantityAdjustmentDefinition {
  const def = adjustment.parse(raw);
  publication(def, !!options.forPublish);
  // Stored published versions are still read so calculation can block them explicitly.
  if (!options.stored && offsetTargetsUnworkedNormal(def))
    throw new RangeError(
      'Late or early departure offsets cannot target normal time, which already excludes unworked minutes'
    );
  if (
    new Set(def.steps.map((s) => s.id)).size !== def.steps.length ||
    new Set(def.steps.map((s) => s.sourceMetric)).size !== def.steps.length
  )
    throw new RangeError(
      'Adjustment steps and source metrics must be distinct'
    );
  if (options.forPublish && !def.steps.length)
    throw new RangeError('Publication requires adjustment steps');
  return def;
}
export function parseAllowanceDefinition(
  raw: unknown,
  options: { forPublish?: boolean } = {}
): WorkQuantityAllowanceDefinition {
  const def = allowance.parse(raw);
  publication(def, !!options.forPublish);
  // Detailed business-day totals cannot be silently allocated to sites or real sessions.
  if (
    def.measurement === 'adjusted_eligible' &&
    (def.perSite ||
      (def.unit === 'occurrence' && def.occurrence === 'attendance_session'))
  )
    throw new RangeError(
      'Adjusted quantities require a complete business-day basis'
    );
  if (
    def.unit === 'occurrence' &&
    def.occurrence === 'attendance_session' &&
    def.measurement !== 'canonical_work'
  )
    throw new RangeError(
      'Session occurrences use verified approved session work minutes'
    );
  if (def.unit === 'fixed_period' && def.perSite)
    throw new RangeError(
      'Fixed monthly quantities cannot be multiplied per site'
    );
  return def;
}
export function parseQuantitySources(raw: unknown): WorkQuantitySources {
  const value = sourcesSchema.parse(raw);
  if (
    new Set(value.days.map((d) => d.date)).size !== value.days.length ||
    new Set(value.sessions.map((s) => s.key)).size !== value.sessions.length
  )
    throw new RangeError(
      'Quantity source dates and real sessions must be unique'
    );
  const ids = value.days.flatMap((d) => d.timesheetIds);
  if (new Set(ids).size !== ids.length || ids.length > 1000)
    throw new RangeError('Canonical sources must be distinct and bounded');
  for (const d of value.days) {
    if (
      d.date < value.period.startOn ||
      d.date > value.period.endOn ||
      d.normalMinutes + d.overtimeMinutes > 1440
    )
      throw new RangeError('Invalid canonical source day');
    const siteIds = d.sites.flatMap((s) => s.timesheetIds);
    if (
      new Set(d.sites.map((s) => s.siteId)).size !== d.sites.length ||
      new Set(siteIds).size !== siteIds.length ||
      siteIds.length !== d.timesheetIds.length ||
      siteIds.some((s) => !d.timesheetIds.includes(s)) ||
      d.sites.reduce((n, s) => n + s.normalMinutes, 0) !== d.normalMinutes ||
      d.sites.reduce((n, s) => n + s.overtimeMinutes, 0) !== d.overtimeMinutes
    )
      throw new RangeError('Canonical site totals must match the complete day');
  }
  return value;
}
