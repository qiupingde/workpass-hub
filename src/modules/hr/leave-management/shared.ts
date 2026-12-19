import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import { leaveEligibilitySchema } from '@/config/hr/leave-eligibility';
import { HR_ROLES } from '@/config/hr/permissions';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  contextAuthorization,
  getContext,
  HrError,
  permissionGuard,
} from '../core';
import { entitlementFundingSchema } from '../leave-entitlements/validation';
import {
  guardLeaveHttpReplay,
  leaveHttpSessionGuard,
} from '../leave-http-session';
import { stable } from '../operations/write';

export const identifier = z.string().min(1).max(100),
  version = z.number().int().positive();
export const idempotencyKey = z.string().min(8).max(120);
const nameTranslations = z
  .object({
    en: z.string().trim().min(1).max(100).optional(),
    zh: z.string().trim().min(1).max(100).optional(),
    bn: z.string().trim().min(1).max(100).optional(),
    ms: z.string().trim().min(1).max(100).optional(),
    th: z.string().trim().min(1).max(100).optional(),
    hi: z.string().trim().min(1).max(100).optional(),
    my: z.string().trim().min(1).max(100).optional(),
    ta: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .optional();
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const applicationInput = z
  .object({
    leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']),
    startOn: z.iso.date(),
    endOn: z.iso.date(),
    policyId: identifier.optional(),
    unit: z.enum(['day', 'half_day', 'hours']).default('day'),
    halfDay: z.enum(['am', 'pm']).optional(),
    startTime: time.optional(),
    endTime: z.union([time, z.literal('24:00')]).optional(),
    fundingFingerprint: z.string().length(64).optional(),
    previewFingerprint: z.string().length(64).optional(),
  })
  .strict();
export const applicantConditions = z
  .object({
    mode: z.enum(['all', 'any']),
    rules: z
      .array(
        z
          .object({
            field: z.enum([
              'personId',
              'role',
              'departmentId',
              'positionId',
              'groupId',
              'customRoleId',
            ]),
            values: z
              .array(identifier)
              .min(1)
              .max(100)
              .refine(
                (v) => new Set(v).size === v.length,
                'Condition values must be unique.'
              ),
          })
          .strict()
          .refine(
            (v) =>
              v.field !== 'role' ||
              v.values.every((role) =>
                (HR_ROLES as readonly string[]).includes(role)
              ),
            'Unknown applicant role.'
          )
      )
      .min(1)
      .max(6),
  })
  .strict()
  .refine(
    (v) => new Set(v.rules.map((r) => r.field)).size === v.rules.length,
    'Use one rule per applicant attribute.'
  );
export const workflowDefinition = z
  .object({
    templateOrigin: z
      .object({
        id: z.enum(['hr-simple', 'supervisor-hr', 'role-duration']),
        version: z.literal(1),
      })
      .strict()
      .optional(),
    name: z.string().trim().min(1).max(100),
    nameTranslations,
    routes: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(100),
            nameTranslations,
            applicant: applicantConditions.optional(),
            leaveTypes: z
              .array(z.enum(['annual', 'sick', 'unpaid', 'other']))
              .max(4),
            minMinutes: z.number().int().min(1).max(44640).optional(),
            maxMinutes: z.number().int().min(1).max(44640).optional(),
            steps: z
              .array(
                z.object({
                  name: z.string().trim().min(1).max(100),
                  nameTranslations,
                  mode: z.enum(['all', 'any']),
                  approvers: z
                    .object({
                      kind: z.enum([
                        'users',
                        'hr',
                        'foreman',
                        'roles',
                        'positions',
                      ]),
                      roleIds: z
                        .array(z.enum(HR_ROLES))
                        .min(1)
                        .max(6)
                        .optional(),
                      positionIds: z
                        .array(identifier)
                        .min(1)
                        .max(20)
                        .optional(),
                      userIds: z.array(identifier).max(20).optional(),
                    })
                    .strict()
                    .refine(
                      (v) =>
                        (v.kind === 'users'
                          ? !!v.userIds?.length
                          : !v.userIds?.length) &&
                        (v.kind === 'roles'
                          ? !!v.roleIds?.length
                          : !v.roleIds?.length) &&
                        (v.kind === 'positions'
                          ? !!v.positionIds?.length
                          : !v.positionIds?.length),
                      'Select matching approvers for the selected stage type.'
                    ),
                })
              )
              .min(1)
              .max(5),
          })
          .strict()
          .refine(
            (v) =>
              v.minMinutes === undefined ||
              v.maxMinutes === undefined ||
              v.minMinutes <= v.maxMinutes
          )
      )
      .min(1)
      .max(8),
  })
  .strict()
  .refine((v) => {
    const r = v.routes.at(-1)!;
    return (
      !r.leaveTypes.length &&
      r.minMinutes === undefined &&
      r.maxMinutes === undefined &&
      r.applicant === undefined
    );
  }, 'The final route must be unconditional.')
  .refine(
    (v) =>
      !v.routes.some(
        (r) =>
          r.applicant ||
          r.steps.some((s) => ['roles', 'positions'].includes(s.approvers.kind))
      ) ||
      v.routes
        .slice(0, -1)
        .every(
          (r) =>
            r.applicant ||
            r.leaveTypes.length ||
            r.minMinutes !== undefined ||
            r.maxMinutes !== undefined
        ),
    'Only the final route may be unconditional.'
  );
export const policyDefinition = z
  .object({
    calculation: z
      .object({
        mode: z.literal('roster'),
        publicHolidays: z.enum(['exclude', 'include']),
        breaks: z.literal('exclude'),
        restDays: z.literal('exclude'),
        halfDay: z.enum(['disabled', 'paid_minutes']),
        yearAttribution: z
          .enum(['natural_date', 'business_date'])
          .nullable()
          .optional(),
      })
      .strict()
      .nullable()
      .optional(),
    code: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),
    name: z.string().trim().min(1).max(100),
    nameTranslations,
    eligibility: leaveEligibilitySchema.optional(),
    annualGrantStrategy: z
      .enum(['full_year_coverage', 'legacy_unrestricted'])
      .optional(),
    medicalEvidence: z
      .object({
        requiredBeforeFinalApproval: z.boolean(),
        dueDaysAfterStart: z.number().int().min(0).max(365).optional(),
      })
      .strict()
      .optional(),
    leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']),
    dailyMinutes: z.number().int().min(2).max(1440),
    dayStartTime: time,
    workWeek: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    entitlementMode: z.enum(['manual', 'annual', 'monthly']),
    annualGrantMinutes: z.number().int().min(0).max(527040),
    monthlyAccrualMinutes: z.number().int().min(0).max(43920),
    allowNegative: z.boolean(),
    quotaMode: z.literal('unlimited').optional(),
    funding: entitlementFundingSchema.optional(),
    allowedUnits: z
      .array(z.enum(['day', 'half_day', 'hours']))
      .min(1)
      .max(3),
  })
  .strict()
  .refine(
    (v) =>
      !v.calculation ||
      (!v.allowedUnits.includes('hours') &&
        (!v.allowedUnits.includes('half_day') ||
          v.calculation.halfDay === 'paid_minutes') &&
        (!v.funding || v.funding.unit === 'minute')),
    'Roster policies require minute funding and explicitly supported units.'
  )
  .refine(
    (v) =>
      v.quotaMode !== 'unlimited' ||
      (v.leaveType === 'unpaid' &&
        v.entitlementMode === 'manual' &&
        v.annualGrantMinutes === 0 &&
        v.monthlyAccrualMinutes === 0 &&
        !v.allowNegative &&
        !v.funding),
    'Unlimited leave requires an unpaid policy without quota, accrual or entitlement funding.'
  )
  .refine(
    (v) => !v.medicalEvidence || v.leaveType === 'sick',
    'Medical evidence rules are only available for sick leave.'
  )
  .refine(
    (v) => minutes(v.dayStartTime) + v.dailyMinutes <= 1440,
    'The daily interval must end before midnight.'
  )
  .refine(
    (v) => !v.allowedUnits.includes('half_day') || v.dailyMinutes % 2 === 0,
    'Half-day policies require an even daily minute count.'
  )
  .refine(
    (v) =>
      (v.entitlementMode === 'annual' || v.annualGrantMinutes === 0) &&
      (v.entitlementMode === 'monthly' || v.monthlyAccrualMinutes === 0),
    'Unused accrual amounts must be zero.'
  )
  .refine(
    (v) =>
      !v.funding ||
      (v.annualGrantMinutes === 0 &&
        v.monthlyAccrualMinutes === 0 &&
        !v.allowNegative &&
        (v.entitlementMode !== 'manual' || v.funding.grantTicks === 0) &&
        (v.funding.unit !== 'day' || !v.allowedUnits.includes('hours'))),
    'Entitlement-lot policies require explicit ticks, no legacy grants, and compatible application units.'
  );
export const calendarDefinition = z
  .object({
    timezone: z
      .string()
      .min(1)
      .max(100)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }),
    holidays: z.array(z.iso.date()).max(1000),
    workingDates: z.array(z.iso.date()).max(1000),
    observanceComponentKey: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (v) => !v.holidays.some((d) => v.workingDates.includes(d)),
    'A date cannot be both a holiday and a working override.'
  );
export const minutes = (s: string) =>
  Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
export const canManage = (ctx: HrContext) =>
  ctx.permissions.includes('leave.manage');
export async function current(ctx: HrContext) {
  let c: HrContext;
  try {
    c = await getContext(ctx.userId, ctx.companyId);
  } catch (e) {
    if (e instanceof HrError && e.status === 403)
      throw new HrError('Membership changed. Reload and try again.', 403);
    throw e;
  }
  if (
    c.membershipId !== ctx.membershipId ||
    c.role !== ctx.role ||
    c.personId !== ctx.personId ||
    (c.selfPayslipEnabled ?? true) !== (ctx.selfPayslipEnabled ?? true) ||
    [...c.permissions].sort().join('|') !==
      [...ctx.permissions].sort().join('|') ||
    (contextAuthorization(ctx) !== undefined &&
      JSON.stringify(contextAuthorization(c)) !==
        JSON.stringify(contextAuthorization(ctx)))
  )
    throw new HrError('Membership changed. Reload and try again.', 403);
  return c;
}
export async function manage(ctx: HrContext, entitlement = false) {
  const fresh = await current(ctx);
  assertPermission(fresh, entitlement ? 'leave.entitlement' : 'leave.manage');
}
export async function scoped(ctx: HrContext, table: any, id: string) {
  const [row] = await db()
    .select()
    .from(table)
    .where(and(eq(table.companyId, ctx.companyId), eq(table.id, id)));
  if (!row) throw new HrError('Record not found in this company', 404);
  return row;
}
export function companyGuard(
  ctx: HrContext,
  require: ReturnType<typeof sql>,
  message = 'Leave configuration changed. Refresh and try again.',
  column = 'name'
) {
  return guard({
    table: hrCompany,
    column,
    where: eq(hrCompany.id, ctx.companyId),
    require,
    message,
  });
}
export function claim(
  ctx: HrContext,
  table: any,
  id: string,
  v: number,
  extra?: ReturnType<typeof sql>
) {
  return companyGuard(
    ctx,
    sql`exists(select 1 from ${table} where ${table.id}=${id} and ${table.companyId}=${ctx.companyId} and ${table.version}=${v} and ${extra ?? sql`1`})`
  );
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
) {
  if (!data.idempotencyKey) return undefined;
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, String(data.idempotencyKey))
      )
    );
  if (!r) return undefined;
  if (
    r.actorId !== ctx.userId ||
    r.action !== action ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  await guardLeaveHttpReplay(ctx);
  return JSON.parse(r.resultJson) as { id: string };
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: { id: string },
  build: (q: any) => AtomicStep[],
  audit: { before?: unknown; after?: unknown; personId?: string } = {}
) {
  const prior = await previous(ctx, action, data);
  if (prior) return prior;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      leaveHttpSessionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: String(data.idempotencyKey),
        action,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'leaveManagement',
          entityId: result.id,
          action,
          reason: String(data.reason ?? ''),
          sensitivity: 'leave',
          ...audit,
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, action, data);
    if (replay) return replay;
    throw e;
  }
  return result;
}
