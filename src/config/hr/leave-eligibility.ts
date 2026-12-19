import { z } from 'zod';

const ids = z
  .array(z.string().trim().min(1).max(100))
  .max(50)
  .refine(
    (values) => new Set(values).size === values.length,
    'Eligibility values must be unique.'
  );

/** Values within a dimension are OR; mode combines the nonempty dimensions. */
export const leaveEligibilitySchema = z
  .object({
    mode: z.enum(['all', 'any']),
    personIds: ids,
    departmentIds: ids,
    positionIds: ids,
    requireEmployment: z.boolean(),
    waitingDays: z.number().int().min(0).max(3650),
  })
  .strict()
  .refine(
    (v) => v.requireEmployment || v.waitingDays === 0,
    'Waiting periods require an employment record.'
  );

export type LeaveEligibility = z.infer<typeof leaveEligibilitySchema>;
export type LeaveEligibilityCode =
  | 'not_in_scope'
  | 'employment_required'
  | 'waiting_period';
