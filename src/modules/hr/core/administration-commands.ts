import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployeeLogin,
  hrEmployment,
  hrMembership,
  hrPerson,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { user } from '@/config/db/schema';
import {
  canGrantRole,
  HR_ROLES,
  permissionsForRole,
  type HrRole,
} from '@/config/hr/permissions';
import {
  APPLICATION_STATUSES,
  RECORD_KINDS,
  type HrContext,
  type HrWorkspace,
} from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditEvent, auditLogValues } from './audit';
import { scopedCompany } from './company';
import {
  assertPermission,
  HrError,
  now,
  permissionGuard,
  requireApplication,
  requireMember,
  requirePerson,
  requireSite,
  scoped,
  singaporeToday,
} from './context';
import {
  expectedVersion,
  relationships,
  save,
  unchanged,
  versionGuard,
} from './persistence';
import {
  personSelfAccessGuard,
  readPersonSelfAccess,
} from './person-self-access';
import {
  applicationSchema,
  assignmentSchema,
  day,
  employmentSchema,
  personSchema,
  recordSchema,
  required,
  siteSchema,
  taskSchema,
  text,
} from './schemas';
import { createStaffMember } from './staff-accounts';
import { isAllowedApplicationTransition } from './transitions';

export async function administrationCommands(
  ctx: HrContext,
  action: string,
  input: unknown
) {
  const data = z.record(z.string(), z.unknown()).parse(input);
  const id = typeof data.id === 'string' ? data.id : null;
  const reason =
    typeof (data.changeReason ?? data.reason) === 'string'
      ? text(4000).parse(data.changeReason ?? data.reason)
      : '';
  const persist = (
    table: any,
    p: any,
    old: any,
    event: any,
    extra?: (q: any, id: string) => AtomicStep[]
  ) => save(ctx, table, p, old, event, extra, { action, reason });
  const eventDate =
    typeof data.occurredOn === 'string'
      ? day.parse(data.occurredOn)
      : singaporeToday();
  if (action === 'company.save') {
    // Company administrators maintain the employer identity used on IPA/CPF records.
    assertPermission(ctx, 'member.write');
    const company = await scopedCompany(ctx);
    expectedVersion(data, company);
    const p = z
      .object({
        name: required(160),
        uen: text(60).default(''),
        cpfNumber: text(80).default(''),
      })
      .parse(data);
    const before = {
      name: company.name,
      uen: company.uen,
      cpfNumber: company.cpfNumber,
    };
    const t = now();
    await atomic((q) => [
      permissionGuard(ctx),
      versionGuard(ctx, hrCompany, company),
      q
        .update(hrCompany)
        .set({ ...p, version: company.version + 1, updatedAt: t })
        .where(eq(hrCompany.id, ctx.companyId)),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'company',
          entityId: ctx.companyId,
          action,
          before,
          after: p,
          reason,
          sensitivity: 'admin',
        })
      ),
    ]);
    return scopedCompany(ctx);
  }
  if (action === 'tag.save') {
    assertPermission(ctx, 'tag.write');
    const old = id ? await scoped(ctx, hrTag, id) : null;
    expectedVersion(data, old);
    const p = z
      .object({
        name: required(80),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .default('#0F766E'),
        description: text(1000).default(''),
        archived: z.boolean().default(false),
      })
      .parse({ ...old, ...data });
    const tagId = old?.id ?? getUuid(),
      t = now();
    const values = {
      ...p,
      nameKey: p.name.normalize('NFKC').toLocaleLowerCase('en-US'),
      id: tagId,
      companyId: ctx.companyId,
      version: (old?.version ?? 0) + 1,
      createdAt: old?.createdAt ?? t,
      updatedAt: t,
    };
    await atomic((q) => [
      permissionGuard(ctx),
      old && versionGuard(ctx, hrTag, old),
      old
        ? q
            .update(hrTag)
            .set(values)
            .where(and(eq(hrTag.id, tagId), eq(hrTag.companyId, ctx.companyId)))
        : q.insert(hrTag).values(values),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'tag',
          entityId: tagId,
          action,
          before: old,
          after: values,
          reason,
          sensitivity: 'tag',
        })
      ),
    ]);
    return scoped(ctx, hrTag, tagId);
  }
  if (action === 'member.createAccount') {
    // No public sign-up: a company admin creates the staff account here, then
    // it joins through the regular member.save rules below.
    assertPermission(ctx, 'member.write');
    return createStaffMember(
      ctx,
      data,
      (member): Promise<unknown> =>
        administrationCommands(ctx, 'member.save', member)
    );
  }
  if (action === 'member.save') {
    assertPermission(ctx, 'member.write');
    const p = z
      .object({
        email: z.email(),
        role: z.enum(HR_ROLES),
        personId: z.string().min(1).max(100).nullable().optional(),
        active: z.boolean().default(true),
        version: z.number().int().positive().optional(),
      })
      .parse(data);
    if (!canGrantRole(ctx.role, p.role))
      throw new HrError('Cannot grant this role', 403);
    const [account] = await db()
      .select()
      .from(user)
      .where(eq(user.email, p.email.trim().toLowerCase()));
    if (!account || account.type === 'api')
      throw new HrError(
        'No account uses this email. Create a new staff account instead.'
      );
    const [existing] = await db()
      .select()
      .from(hrMembership)
      .where(
        and(
          eq(hrMembership.companyId, ctx.companyId),
          eq(hrMembership.userId, account.id)
        )
      );
    if (id && existing?.id !== id)
      throw new HrError('Member ID does not match the email');
    expectedVersion(data, existing);
    const personId =
      p.personId === undefined ? (existing?.personId ?? null) : p.personId;
    const changingBinding = !existing || existing.personId !== personId;
    if (changingBinding) {
      const [login] = await db()
        .select({ personId: hrEmployeeLogin.personId })
        .from(hrEmployeeLogin)
        .where(
          and(
            eq(hrEmployeeLogin.companyId, ctx.companyId),
            eq(hrEmployeeLogin.userId, account.id)
          )
        );
      if (login && login.personId !== personId)
        throw new HrError(
          'Issued employee account cannot be reassigned. Create a separate account.',
          409
        );
    }
    if (p.role === 'employee' && p.active && !personId)
      throw new HrError(
        'An active employee account must be linked to a personnel profile'
      );
    if (personId) {
      await requirePerson(ctx, personId);
      const [linked] = await db()
        .select({ id: hrMembership.id })
        .from(hrMembership)
        .where(
          and(
            eq(hrMembership.companyId, ctx.companyId),
            eq(hrMembership.personId, personId)
          )
        );
      if (linked && linked.id !== existing?.id)
        throw new HrError(
          'This personnel profile is already linked to another account',
          409
        );
    }
    const bindingPolicy =
      changingBinding && personId
        ? await readPersonSelfAccess(ctx.companyId, personId)
        : null;
    const company = await scopedCompany(ctx);
    const memberId = existing?.id ?? getUuid();
    const t = now();
    await atomic((q) => [
      permissionGuard(ctx),
      versionGuard(ctx, hrCompany, company),
      existing && versionGuard(ctx, hrMembership, existing),
      changingBinding &&
        personId &&
        personSelfAccessGuard(ctx.companyId, personId, bindingPolicy),
      changingBinding &&
        guard({
          table: hrCompany,
          column: 'id',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`not exists (select 1 from ${hrEmployeeLogin} where ${hrEmployeeLogin.companyId} = ${ctx.companyId} and ${hrEmployeeLogin.userId} = ${account.id} and ${hrEmployeeLogin.personId} is not ${personId})`,
          message:
            'Issued employee account cannot be reassigned. Create a separate account.',
        }),
      personId &&
        guard({
          table: hrPerson,
          column: 'id',
          where: and(
            eq(hrPerson.id, personId),
            eq(hrPerson.companyId, ctx.companyId)
          ),
          require: sql`not exists (select 1 from ${hrMembership} where ${hrMembership.companyId} = ${ctx.companyId} and ${hrMembership.personId} = ${personId} and ${hrMembership.id} <> ${memberId})`,
          message:
            'This personnel profile is already linked to another account',
        }),
      existing?.role === 'admin' &&
        existing.active &&
        (!p.active || p.role !== 'admin') &&
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`(select count(*) from ${hrMembership} where ${hrMembership.companyId} = ${ctx.companyId} and ${hrMembership.role} = 'admin' and ${hrMembership.active} = 1) > 1`,
          message: 'At least one active company administrator is required',
        }),
      q
        .update(hrCompany)
        .set({ version: company.version + 1, updatedAt: t })
        .where(eq(hrCompany.id, ctx.companyId)),
      existing
        ? q
            .update(hrMembership)
            .set({
              role: p.role,
              personId,
              active: p.active,
              ...(changingBinding
                ? { selfPayslipEnabled: bindingPolicy?.payslipEnabled ?? true }
                : {}),
              version: existing.version + 1,
              updatedAt: t,
            })
            .where(eq(hrMembership.id, existing.id))
        : q.insert(hrMembership).values({
            id: memberId,
            companyId: ctx.companyId,
            userId: account.id,
            role: p.role,
            personId,
            active: p.active,
            selfPayslipEnabled: bindingPolicy?.payslipEnabled ?? true,
            version: 1,
            createdAt: t,
            updatedAt: t,
          }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'member',
          entityId: memberId,
          action,
          before: existing ?? null,
          after: {
            id: memberId,
            companyId: ctx.companyId,
            userId: account.id,
            role: p.role,
            personId,
            active: p.active,
            version: (existing?.version ?? 0) + 1,
          },
          reason,
          sensitivity: 'admin',
        })
      ),
    ]);
    return { ok: true, id: memberId };
  }
  throw new HrError('Unknown HR command');
}
