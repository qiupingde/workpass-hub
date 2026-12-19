import { z } from 'zod';

export const entitlementDate = z.iso
  .date()
  .refine((v) => v >= '2000-01-01' && v <= '2199-12-31');
const ticks = z.number().int().min(0).max(2147483647);
export const entitlementFundingSchema = z
  .object({
    kind: z.literal('entitlement_lots'),
    unit: z.enum(['minute', 'day']),
    grantTicks: ticks,
    grantStartOn: entitlementDate,
    automaticExpiry: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('none') }).strict(),
      z.object({ kind: z.literal('calendar_year_end') }).strict(),
      z
        .object({
          kind: z.literal('months_after_grant'),
          months: z.number().int().min(1).max(120),
        })
        .strict(),
    ]),
    carry: z
      .object({
        enabled: z.boolean(),
        ratioBasisPoints: z.number().int().min(0).max(10000),
        capTicks: ticks.nullable(),
        validMonths: z.number().int().min(1).max(120),
        maxGenerations: z.number().int().min(0).max(20),
      })
      .strict(),
    manualSourceKind: z.enum([
      'manual_confirmation',
      'public_holiday',
      'approved_ph_work',
    ]),
    electionGroup: z
      .string()
      .trim()
      .regex(/^[A-Za-z][A-Za-z0-9_-]{0,79}$/),
    applicabilityNote: z.string().trim().min(1).max(2000),
  })
  .strict();
export const parseEntitlementFunding = (raw: unknown) =>
  entitlementFundingSchema.parse(raw);
