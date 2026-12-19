import { createHash, randomBytes } from 'node:crypto';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { and, asc, eq, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  assertTenantCompany,
  getTenantRequestBinding,
} from '@/core/tenant-domains/scope';
import {
  hrAuditLog,
  hrCompany,
  hrCompanyLogin,
  hrEmployeeLogin,
  hrLoginThrottle,
  hrMembership,
  hrPerson,
  hrPersonSelfAccess,
} from '@/config/db/hr-core-schema';
import { account, session, user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import { employmentAttendanceCondition } from '@/modules/hr/attendance/employment';
import { getUuid } from '@/lib/hash';

import { auditLogValues } from './audit';
import {
  assertCurrentContext,
  assertPermission,
  getContext,
  HrError,
  permissionGuard,
  requirePerson,
} from './context';
import { employeeAccessSessionGuard } from './employee-access-session';
import {
  employeeIssueFingerprint,
  employeeIssueReceiptInsert,
  readEmployeeIssueReceipt,
} from './employee-issue-recovery';
import {
  employeeResetFingerprint,
  employeeResetReceiptInsert,
  readEmployeeResetReceipt,
} from './employee-reset-recovery';
import { identityTrimCharacters } from './identity-normalization';
import { versionGuard } from './persistence';
import {
  personSelfAccessGuard,
  readPersonSelfAccess,
} from './person-self-access';
import {
  personnelCodeSnapshot,
  readPersonnelCodeSnapshot,
} from './personnel-code-snapshot';

export const employeeNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/);
export const publicCompanyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/);
const invalidCredentials = () =>
  new HrError('Company, employee number or password is incorrect.', 401);
export function assertEmployeeLoginManager(ctx: HrContext) {
  if (ctx.role !== 'admin' && ctx.role !== 'hr')
    throw new HrError(
      'Only HR and company administrators can issue employee access.',
      403
    );
}

/** Minimal, bounded choices for issuing access; never return identity documents. */
export async function searchEmployeeAccessPeople(
  ctx: HrContext,
  raw: string,
  rawPage: unknown = 1
) {
  assertEmployeeLoginManager(ctx);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'employee_access.issue');
  assertPermission(ctx, 'person.read');
  const search = z.string().trim().max(100).parse(raw);
  const page = z.coerce.number().int().min(1).max(10000).parse(rawPage);
  const rows: Array<{
    id: string;
    fullName: string;
    personnelCode: string;
    version: number;
  }> = await db()
    .select({
      id: hrPerson.id,
      fullName: hrPerson.fullName,
      personnelCode: hrPerson.personnelCode,
      version: hrPerson.version,
    })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.status, 'active'),
        search
          ? sql`(instr(lower(${hrPerson.fullName}), lower(${search})) > 0 or instr(lower(${hrPerson.personnelCode}), lower(${search})) > 0)`
          : undefined
      )
    )
    .orderBy(asc(sql`lower(${hrPerson.fullName})`), asc(hrPerson.id))
    .limit(51)
    .offset((page - 1) * 50);
  await assertCurrentContext(ctx);
  return { items: rows.slice(0, 50), hasMore: rows.length > 50, page };
}

export async function employeeLoginSettings(ctx: HrContext) {
  assertEmployeeLoginManager(ctx);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'employee_access.issue');
  const [settings] = await db()
    .select()
    .from(hrCompanyLogin)
    .where(eq(hrCompanyLogin.companyId, ctx.companyId));
  const accounts: Array<{
    personId: string;
    employeeNumber: string;
    requiresPasswordChange: boolean;
    managedAccount: boolean;
    membershipId: string | null;
    membershipVersion: number | null;
    membershipActive: boolean | null;
    membershipPayslipEnabled: boolean | null;
    policyPayslipEnabled: boolean | null;
    policyPersonId: string | null;
  }> = await db()
    .select({
      personId: hrEmployeeLogin.personId,
      employeeNumber: hrEmployeeLogin.employeeNumber,
      requiresPasswordChange: hrEmployeeLogin.requiresPasswordChange,
      managedAccount: hrEmployeeLogin.managedAccount,
      membershipId: hrMembership.id,
      membershipVersion: hrMembership.version,
      membershipActive: hrMembership.active,
      membershipPayslipEnabled: hrMembership.selfPayslipEnabled,
      policyPayslipEnabled: hrPersonSelfAccess.payslipEnabled,
      policyPersonId: hrPerson.id,
    })
    .from(hrEmployeeLogin)
    .leftJoin(
      hrMembership,
      and(
        eq(hrMembership.companyId, hrEmployeeLogin.companyId),
        eq(hrMembership.personId, hrEmployeeLogin.personId),
        eq(hrMembership.userId, hrEmployeeLogin.userId)
      )
    )
    .leftJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, hrEmployeeLogin.companyId),
        eq(hrPerson.id, hrEmployeeLogin.personId)
      )
    )
    .leftJoin(
      hrPersonSelfAccess,
      and(
        eq(hrPersonSelfAccess.companyId, hrEmployeeLogin.companyId),
        eq(hrPersonSelfAccess.personId, hrEmployeeLogin.personId)
      )
    )
    .where(eq(hrEmployeeLogin.companyId, ctx.companyId));
  const members: Array<{
    personId: string | null;
    membershipId: string;
    membershipVersion: number;
    membershipActive: boolean;
    membershipPayslipEnabled: boolean;
    policyPayslipEnabled: boolean | null;
  }> = await db()
    .select({
      personId: hrMembership.personId,
      membershipId: hrMembership.id,
      membershipVersion: hrMembership.version,
      membershipActive: hrMembership.active,
      membershipPayslipEnabled: hrMembership.selfPayslipEnabled,
      policyPayslipEnabled: hrPersonSelfAccess.payslipEnabled,
    })
    .from(hrMembership)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, hrMembership.companyId),
        eq(hrPerson.id, hrMembership.personId)
      )
    )
    .leftJoin(
      hrPersonSelfAccess,
      and(
        eq(hrPersonSelfAccess.companyId, hrMembership.companyId),
        eq(hrPersonSelfAccess.personId, hrMembership.personId)
      )
    )
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        isNotNull(hrMembership.personId)
      )
    );
  await assertCurrentContext(ctx);
  return {
    settings: settings ?? {
      companyId: ctx.companyId,
      publicCode: '',
      enabled: false,
      version: 0,
    },
    accounts: accounts.map(
      ({
        membershipPayslipEnabled,
        policyPayslipEnabled,
        policyPersonId,
        ...row
      }) => ({
        ...row,
        selfPayslipEnabled:
          membershipPayslipEnabled == null
            ? null
            : !!policyPersonId &&
              membershipPayslipEnabled &&
              policyPayslipEnabled !== false,
      })
    ),
    members: members.map(
      ({ membershipPayslipEnabled, policyPayslipEnabled, ...row }) => ({
        ...row,
        selfPayslipEnabled:
          membershipPayslipEnabled && policyPayslipEnabled !== false,
      })
    ),
  };
}

/** Bounded v2 views: the configuration and only the selected person's access. */
export async function employeeAccessSummary(ctx: HrContext) {
  assertEmployeeLoginManager(ctx);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'employee_access.issue');
  const [settings] = await db()
    .select()
    .from(hrCompanyLogin)
    .where(eq(hrCompanyLogin.companyId, ctx.companyId));
  await assertCurrentContext(ctx);
  return {
    format: 'employee-access-v2',
    issueRecoveryVersion: 1,
    resetRecoveryVersion: 1,
    settings: settings ?? {
      companyId: ctx.companyId,
      publicCode: '',
      enabled: false,
      version: 0,
    },
  };
}

export async function employeeAccessPerson(ctx: HrContext, raw: string) {
  assertEmployeeLoginManager(ctx);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'employee_access.issue');
  assertPermission(ctx, 'person.read');
  const id = z.string().min(1).max(100).parse(raw);
  const [row]: Array<{
    id: string;
    loginPersonId: string | null;
    employeeNumber: string | null;
    requiresPasswordChange: boolean | null;
    managedAccount: boolean | null;
    loginUserId: string | null;
    membershipId: string | null;
    membershipUserId: string | null;
    membershipVersion: number | null;
    membershipActive: boolean | null;
    membershipPayslipEnabled: boolean | null;
    policyEnabled: boolean | null;
    policyVersion: number | null;
  }> = await db()
    .select({
      id: hrPerson.id,
      loginPersonId: hrEmployeeLogin.personId,
      employeeNumber: hrEmployeeLogin.employeeNumber,
      requiresPasswordChange: hrEmployeeLogin.requiresPasswordChange,
      managedAccount: hrEmployeeLogin.managedAccount,
      loginUserId: hrEmployeeLogin.userId,
      membershipId: hrMembership.id,
      membershipUserId: hrMembership.userId,
      membershipVersion: hrMembership.version,
      membershipActive: hrMembership.active,
      membershipPayslipEnabled: hrMembership.selfPayslipEnabled,
      policyEnabled: hrPersonSelfAccess.payslipEnabled,
      policyVersion: hrPersonSelfAccess.version,
    })
    .from(hrPerson)
    .leftJoin(
      hrEmployeeLogin,
      and(
        eq(hrEmployeeLogin.companyId, hrPerson.companyId),
        eq(hrEmployeeLogin.personId, hrPerson.id)
      )
    )
    .leftJoin(
      hrMembership,
      and(
        eq(hrMembership.companyId, hrPerson.companyId),
        eq(hrMembership.personId, hrPerson.id)
      )
    )
    .leftJoin(
      hrPersonSelfAccess,
      and(
        eq(hrPersonSelfAccess.companyId, hrPerson.companyId),
        eq(hrPersonSelfAccess.personId, hrPerson.id)
      )
    )
    .where(and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, id)))
    .limit(1);
  if (!row) throw new HrError('Record not found in this company', 404);
  await assertCurrentContext(ctx);
  const member = row.membershipId
    ? {
        personId: id,
        membershipId: row.membershipId,
        membershipVersion: row.membershipVersion!,
        membershipActive: row.membershipActive!,
        selfPayslipEnabled:
          row.membershipPayslipEnabled! && row.policyEnabled !== false,
      }
    : null;
  const sameMember =
    member && row.membershipUserId === row.loginUserId ? member : null;
  const account = row.loginPersonId
    ? {
        personId: id,
        employeeNumber: row.employeeNumber!,
        requiresPasswordChange: row.requiresPasswordChange!,
        managedAccount: row.managedAccount!,
        membershipId: sameMember?.membershipId ?? null,
        membershipVersion: sameMember?.membershipVersion ?? null,
        membershipActive: sameMember?.membershipActive ?? null,
        selfPayslipEnabled: sameMember?.selfPayslipEnabled ?? null,
      }
    : null;
  const unbound =
    !member &&
    ctx.role === 'admin' &&
    ctx.permissions.includes('tenant.roles.manage')
      ? {
          available: true,
          enabled: row.policyEnabled ?? true,
          version: row.policyVersion ?? 0,
        }
      : null;
  return {
    format: 'employee-access-person-v2',
    companyId: ctx.companyId,
    personId: id,
    account,
    member,
    unbound,
  };
}

/** Read the policy only for an unbound person, so it can be reviewed before issuing access. */
export async function unboundPersonPayslipAccess(
  ctx: HrContext,
  personId: string
) {
  if (ctx.role !== 'admin') throw new HrError('Permission denied', 403);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'tenant.roles.manage');
  const id = z.string().min(1).max(100).parse(personId);
  await requirePerson(ctx, id);
  const [member] = await db()
    .select({ id: hrMembership.id })
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.personId, id)
      )
    );
  const policy = await readPersonSelfAccess(ctx.companyId, id);
  await assertCurrentContext(ctx);
  return {
    available: !member,
    enabled: policy?.payslipEnabled ?? true,
    version: policy?.version ?? 0,
  };
}

/** Set an unbound person's policy; concurrent account creation must make this fail. */
export async function setUnboundPersonPayslipAccess(
  ctx: HrContext,
  input: unknown,
  sessionId?: string
) {
  if (ctx.role !== 'admin') throw new HrError('Permission denied', 403);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'tenant.roles.manage');
  const data = z
    .object({
      personId: z.string().min(1).max(100),
      version: z.number().int().nonnegative(),
      enabled: z.boolean(),
    })
    .strict()
    .parse(input);
  await requirePerson(ctx, data.personId);
  const policy = await readPersonSelfAccess(ctx.companyId, data.personId);
  if ((policy?.version ?? 0) !== data.version)
    throw new HrError('Record changed. Reload before saving.', 409);
  const t = Date.now();
  await atomic((q) => [
    permissionGuard(ctx),
    employeeAccessSessionGuard(ctx, sessionId),
    personSelfAccessGuard(ctx.companyId, data.personId, policy),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`not exists (select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.personId}=${data.personId})`,
      message: 'Record changed. Reload before saving.',
    }),
    policy
      ? q
          .update(hrPersonSelfAccess)
          .set({
            payslipEnabled: data.enabled,
            version: policy.version + 1,
            updatedAt: t,
          })
          .where(
            and(
              eq(hrPersonSelfAccess.companyId, ctx.companyId),
              eq(hrPersonSelfAccess.personId, data.personId)
            )
          )
      : q.insert(hrPersonSelfAccess).values({
          companyId: ctx.companyId,
          personId: data.personId,
          payslipEnabled: data.enabled,
          version: 1,
          updatedAt: t,
        }),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'person',
        entityId: data.personId,
        action: 'person.selfPayslipAccess',
        before: {
          selfPayslipEnabled: policy?.payslipEnabled ?? true,
          version: policy?.version ?? 0,
        },
        after: {
          selfPayslipEnabled: data.enabled,
          version: (policy?.version ?? 0) + 1,
        },
        sensitivity: 'admin',
      })
    ),
  ]);
  return { enabled: data.enabled, version: (policy?.version ?? 0) + 1 };
}

/** Change only an employee's own payslip access; login and clock permissions remain separate. */
export async function setEmployeePayslipAccess(
  ctx: HrContext,
  input: unknown,
  sessionId?: string
) {
  if (ctx.role !== 'admin') throw new HrError('Permission denied', 403);
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'tenant.roles.manage');
  const data = z
    .object({
      personId: z.string().min(1).max(100),
      membershipId: z.string().min(1).max(100),
      version: z.number().int().positive(),
      enabled: z.boolean(),
    })
    .strict()
    .parse(input);
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.id, data.membershipId),
        eq(hrMembership.personId, data.personId),
        eq(hrMembership.active, true)
      )
    );
  if (!member) throw new HrError('Record not found in this company', 404);
  if (member.version !== data.version)
    throw new HrError('Record changed. Reload before saving.', 409);
  const policy = await readPersonSelfAccess(ctx.companyId, data.personId);
  const t = Date.now();
  await atomic((q) => [
    permissionGuard(ctx),
    employeeAccessSessionGuard(ctx, sessionId),
    personSelfAccessGuard(ctx.companyId, data.personId, policy),
    guard({
      table: hrMembership,
      column: 'id',
      where: and(
        eq(hrMembership.id, member.id),
        eq(hrMembership.companyId, ctx.companyId)
      ),
      require: and(
        eq(hrMembership.version, member.version),
        eq(hrMembership.personId, data.personId),
        eq(hrMembership.userId, member.userId),
        eq(hrMembership.active, true),
        eq(hrMembership.selfPayslipEnabled, member.selfPayslipEnabled)
      )!,
      message: 'Record changed. Reload before saving.',
    }),
    q
      .update(hrMembership)
      .set({
        selfPayslipEnabled: data.enabled,
        version: member.version + 1,
        updatedAt: t,
      })
      .where(
        and(
          eq(hrMembership.id, member.id),
          eq(hrMembership.companyId, ctx.companyId)
        )
      ),
    policy
      ? q
          .update(hrPersonSelfAccess)
          .set({
            payslipEnabled: data.enabled,
            version: policy.version + 1,
            updatedAt: t,
          })
          .where(
            and(
              eq(hrPersonSelfAccess.companyId, ctx.companyId),
              eq(hrPersonSelfAccess.personId, data.personId)
            )
          )
      : q.insert(hrPersonSelfAccess).values({
          companyId: ctx.companyId,
          personId: data.personId,
          payslipEnabled: data.enabled,
          version: 1,
          updatedAt: t,
        }),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'member',
        entityId: member.id,
        action: 'member.selfPayslipAccess',
        before: {
          selfPayslipEnabled:
            member.selfPayslipEnabled && policy?.payslipEnabled !== false,
          version: member.version,
        },
        after: {
          selfPayslipEnabled: data.enabled,
          version: member.version + 1,
        },
        sensitivity: 'admin',
      })
    ),
  ]);
  return {
    membershipId: member.id,
    version: member.version + 1,
    enabled: data.enabled,
  };
}

export async function configureEmployeeLogin(
  ctx: HrContext,
  input: unknown,
  sessionId?: string
) {
  if (ctx.role !== 'admin')
    throw new HrError(
      'Only company administrators can publish the employee login directory.',
      403
    );
  assertPermission(ctx, 'employee_access.configure');
  const p = z
    .object({
      publicCode: publicCompanyCodeSchema,
      enabled: z.boolean(),
      version: z.number().int().min(0),
    })
    .parse(input);
  const [old] = await db()
    .select()
    .from(hrCompanyLogin)
    .where(eq(hrCompanyLogin.companyId, ctx.companyId));
  if ((old?.version ?? 0) !== p.version)
    throw new HrError(
      'Company login settings changed. Reload and try again.',
      409
    );
  const [company] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  const collision = await db()
    .select({ id: hrCompanyLogin.companyId })
    .from(hrCompanyLogin)
    .where(
      and(
        eq(hrCompanyLogin.publicCode, p.publicCode),
        ne(hrCompanyLogin.companyId, ctx.companyId)
      )
    );
  if (collision.length)
    throw new HrError('This public company code is already in use.', 409);
  const next = {
    companyId: ctx.companyId,
    publicCode: p.publicCode,
    enabled: p.enabled,
    version: p.version + 1,
    updatedAt: Date.now(),
  };
  await atomic((q) => [
    permissionGuard(ctx),
    employeeAccessSessionGuard(ctx, sessionId),
    versionGuard(ctx, hrCompany, company),
    q
      .update(hrCompany)
      .set({ version: company.version + 1, updatedAt: Date.now() })
      .where(eq(hrCompany.id, ctx.companyId)),
    old
      ? q
          .update(hrCompanyLogin)
          .set(next)
          .where(eq(hrCompanyLogin.companyId, ctx.companyId))
      : q.insert(hrCompanyLogin).values(next),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'company',
        entityId: ctx.companyId,
        action: 'company.employeeLogin.configure',
        before: old ?? null,
        after: next,
        sensitivity: 'admin',
      })
    ),
  ]);
  return next;
}

/** Generates access for a person, never resets a pre-existing global account. */
export async function issueEmployeeLogin(
  ctx: HrContext,
  input: unknown,
  sessionId?: string
) {
  assertEmployeeLoginManager(ctx);
  assertPermission(ctx, 'employee_access.issue');
  const p = z
    .object({
      personId: z.string().min(1).max(100),
      version: z.number().int().positive(),
      idempotencyKey: z.string().uuid().optional(),
    })
    .parse(input);
  const fingerprint = employeeIssueFingerprint(p.personId, p.version);
  const replay = async () => {
    if (!p.idempotencyKey) return null;
    const receipt = await readEmployeeIssueReceipt(
      ctx,
      { requestKey: p.idempotencyKey },
      sessionId
    );
    if (receipt.status === 'unresolved') return null;
    if (receipt.status === 'cancelled')
      throw new HrError('This operation was cancelled. Start again.', 409);
    if (receipt.fingerprint !== fingerprint)
      throw new HrError('Operation is unavailable.', 409);
    return {
      ...receipt.result,
      initialPassword: null,
      alreadyIssued: true,
      recovered: true,
    };
  };
  const previous = await replay();
  if (previous) return previous;
  const person = await requirePerson(ctx, p.personId);
  if (person.version !== p.version) {
    const prior = await replay();
    if (prior) return prior;
    throw new HrError('Person changed. Reload and try again.', 409);
  }
  if (person.status !== 'active')
    throw new HrError(
      'Activate the personnel profile before issuing employee access.',
      409
    );
  const [existing] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(
      and(
        eq(hrEmployeeLogin.companyId, ctx.companyId),
        eq(hrEmployeeLogin.personId, person.id)
      )
    );
  if (existing) {
    try {
      await atomic((q) => [
        permissionGuard(ctx),
        employeeAccessSessionGuard(ctx, sessionId),
        guard({
          table: hrCompany,
          column: 'id',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`exists(select 1 from ${hrPerson} p where p.id=${person.id} and p.company_id=${ctx.companyId} and p.version=${person.version} and p.status='active')
            and exists(select 1 from ${hrEmployeeLogin} l where l.id=${existing.id} and l.company_id=${ctx.companyId} and l.person_id=${person.id} and l.user_id=${existing.userId} and l.employee_number=${existing.employeeNumber} and l.managed_account=${existing.managedAccount} and l.requires_password_change=${existing.requiresPasswordChange})`,
          message: 'Employee access changed. Reload and try again.',
        }),
        p.idempotencyKey &&
          employeeIssueReceiptInsert(q, ctx, p.idempotencyKey, fingerprint, {
            personId: person.id,
            employeeNumber: existing.employeeNumber,
            createdNewAccount: false,
            requiresPasswordChange: existing.requiresPasswordChange,
            alreadyIssued: true,
          }),
      ]);
    } catch (error) {
      const prior = await replay();
      if (prior) return prior;
      throw error;
    }
    return {
      personId: person.id,
      employeeNumber: existing.employeeNumber,
      initialPassword: null,
      requiresPasswordChange: existing.requiresPasswordChange,
      alreadyIssued: true,
    };
  }
  const [company] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.personId, person.id)
      )
    );
  if (member && !member.active)
    throw new HrError(
      'Reactivate the company membership before issuing access.',
      409
    );
  // HR may issue ordinary employee access. Existing privileged memberships need an administrator.
  if (member && member.role !== 'employee' && ctx.role !== 'admin')
    throw new HrError('An administrator must issue access for this role.', 403);
  const newMemberPolicy = member
    ? null
    : await readPersonSelfAccess(ctx.companyId, person.id);
  const parsedNumber = employeeNumberSchema.safeParse(
    person.personnelCode.trim() ||
      `EMP-${randomBytes(4).toString('hex').toUpperCase()}`
  );
  if (!parsedNumber.success)
    throw new HrError(
      'Edit the personnel code first: use 3 to 32 letters, digits, hyphens or underscores.'
    );
  const employeeNumber = parsedNumber.data;
  const codeSnapshot = await readPersonnelCodeSnapshot(
    ctx.companyId,
    person.id
  );
  if (codeSnapshot.codes.includes(employeeNumber))
    throw new HrError(
      'This personnel code is duplicated. Resolve it before issuing access.',
      409
    );
  const clashes = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        ne(hrPerson.id, person.id),
        sql`upper(trim(${hrPerson.personnelCode}, ${identityTrimCharacters}))=${employeeNumber}`
      )
    );
  if (clashes.length)
    throw new HrError(
      'This personnel code is duplicated. Resolve it before issuing access.',
      409
    );
  const userId = member?.userId ?? getUuid(),
    t = Date.now();
  if (member) {
    const [credential] = await db()
      .select({ id: account.id })
      .from(account)
      .innerJoin(user, eq(user.id, account.userId))
      .where(
        and(
          eq(account.userId, userId),
          eq(account.providerId, 'credential'),
          eq(user.type, 'user'),
          sql`${account.password} is not null`
        )
      );
    if (!credential)
      throw new HrError(
        'This existing account has no password. Its owner must set a password first.',
        409
      );
  }
  const initialPassword = member
    ? null
    : `W${randomBytes(12).toString('base64url')}9!`;
  const passwordHash = initialPassword
    ? await hashPassword(initialPassword)
    : null;
  const login = {
    id: getUuid(),
    companyId: ctx.companyId,
    personId: person.id,
    userId,
    employeeNumber,
    managedAccount: !member,
    requiresPasswordChange: !member,
    createdAt: t,
    createdBy: ctx.userId,
  };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      employeeAccessSessionGuard(ctx, sessionId),
      versionGuard(ctx, hrPerson, person),
      versionGuard(ctx, hrCompany, company),
      member && versionGuard(ctx, hrMembership, member),
      !member &&
        personSelfAccessGuard(ctx.companyId, person.id, newMemberPolicy),
      guard({
        table: hrPerson,
        column: 'personnelCode',
        where: eq(hrPerson.id, person.id),
        require: sql`${personnelCodeSnapshot(ctx.companyId, person.id)} = ${codeSnapshot.snapshot}`,
        message: 'Record changed. Reload before saving.',
      }),
      q
        .update(hrCompany)
        .set({ version: company.version + 1, updatedAt: t })
        .where(eq(hrCompany.id, ctx.companyId)),
      q
        .update(hrPerson)
        .set({
          personnelCode: employeeNumber,
          version: person.version + 1,
          updatedAt: t,
        })
        .where(eq(hrPerson.id, person.id)),
      !member &&
        q.insert(user).values({
          id: userId,
          name: person.fullName,
          email: `${userId}@employee.workpass.invalid`,
          emailVerified: false,
          type: 'user',
        }),
      !member &&
        q.insert(account).values({
          id: getUuid(),
          accountId: userId,
          providerId: 'credential',
          userId,
          password: passwordHash,
        }),
      !member &&
        q.insert(hrMembership).values({
          id: getUuid(),
          companyId: ctx.companyId,
          userId,
          personId: person.id,
          role: 'employee',
          active: true,
          selfPayslipEnabled: newMemberPolicy?.payslipEnabled ?? true,
          version: 1,
          createdAt: t,
          updatedAt: t,
        }),
      q.insert(hrEmployeeLogin).values(login),
      p.idempotencyKey &&
        employeeIssueReceiptInsert(q, ctx, p.idempotencyKey, fingerprint, {
          personId: person.id,
          employeeNumber,
          createdNewAccount: !member,
          requiresPasswordChange: !member,
          alreadyIssued: false,
        }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'person',
          entityId: person.id,
          personId: person.id,
          action: 'person.employeeLogin.issue',
          after: { employeeNumber, userId, newAccount: !member },
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (error) {
    const prior = await replay();
    if (prior) return prior;
    throw error;
  }
  return {
    personId: person.id,
    employeeNumber,
    initialPassword,
    requiresPasswordChange: !member,
    alreadyIssued: false,
  };
}

/** Recovery for a lost or forgotten password on an account this company
 * issued: a fresh one-time password replaces the old one, every session of the
 * account is signed out, and the employee must change it on next sign-in.
 * Accounts the employee owns elsewhere are never reset by the company. */
export async function resetEmployeeLogin(
  ctx: HrContext,
  input: unknown,
  sessionId?: string
) {
  assertEmployeeLoginManager(ctx);
  assertPermission(ctx, 'employee_access.issue');
  const p = z
    .object({
      personId: z.string().min(1).max(100),
      version: z.number().int().positive(),
      reason: z.string().trim().min(1).max(500),
      idempotencyKey: z.string().uuid().optional(),
    })
    .parse(input);
  const fingerprint = p.idempotencyKey
    ? employeeResetFingerprint(p.personId, p.version, p.reason)
    : '';
  const replay = async () => {
    if (!p.idempotencyKey) return null;
    const receipt = await readEmployeeResetReceipt(
      ctx,
      { requestKey: p.idempotencyKey },
      sessionId
    );
    if (receipt.status === 'unresolved') return null;
    if (receipt.status === 'cancelled')
      throw new HrError('This operation was cancelled. Start again.', 409);
    if (receipt.fingerprint !== fingerprint)
      throw new HrError('Operation is unavailable.', 409);
    return {
      ...receipt.result,
      initialPassword: null,
      alreadyIssued: true,
      recovered: true,
    };
  };
  const previous = await replay();
  if (previous) return previous;
  const person = await requirePerson(ctx, p.personId);
  if (person.version !== p.version) {
    const prior = await replay();
    if (prior) return prior;
    throw new HrError('Person changed. Reload and try again.', 409);
  }
  if (person.status !== 'active')
    throw new HrError(
      'Activate the personnel profile before issuing employee access.',
      409
    );
  const [login] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(
      and(
        eq(hrEmployeeLogin.companyId, ctx.companyId),
        eq(hrEmployeeLogin.personId, person.id)
      )
    );
  if (!login) throw new HrError('Issue employee access first.', 409);
  if (!login.managedAccount)
    throw new HrError(
      'This employee signs in with their own account. They must reset its password themselves.',
      409
    );
  const [otherMembership] = await db()
    .select({ id: hrMembership.id })
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.userId, login.userId),
        ne(hrMembership.companyId, ctx.companyId)
      )
    )
    .limit(1);
  if (otherMembership)
    throw new HrError(
      'This account requires a different recovery process. Contact support.',
      409
    );
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.userId, login.userId),
        eq(hrMembership.personId, person.id)
      )
    );
  if (!member?.active)
    throw new HrError(
      'Reactivate the company membership before issuing access.',
      409
    );
  if (member.role !== 'employee' && ctx.role !== 'admin')
    throw new HrError('An administrator must issue access for this role.', 403);
  const [credential] = await db()
    .select()
    .from(account)
    .where(
      and(
        eq(account.userId, login.userId),
        eq(account.providerId, 'credential')
      )
    );
  if (!credential)
    throw new HrError(
      'This existing account has no password. Its owner must set a password first.',
      409
    );
  const initialPassword = `W${randomBytes(12).toString('base64url')}9!`;
  const passwordHash = await hashPassword(initialPassword);
  const before = credential.password;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      employeeAccessSessionGuard(ctx, sessionId),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists (select 1 from ${hrEmployeeLogin} l where l.id=${login.id} and l.company_id=${ctx.companyId} and l.person_id=${person.id} and l.user_id=${login.userId} and l.managed_account=1)
        and exists (select 1 from ${hrPerson} p where p.id=${person.id} and p.company_id=${ctx.companyId} and p.version=${person.version} and p.status='active')
        and exists (select 1 from ${hrMembership} m where m.id=${member.id} and m.company_id=${ctx.companyId} and m.user_id=${login.userId} and m.person_id=${person.id} and m.active=1 and m.role=${member.role} and m.version=${member.version})
        and exists (select 1 from ${account} a where a.id=${credential.id} and a.user_id=${login.userId} and a.provider_id='credential' and a.password is ${before})
        and not exists (select 1 from ${hrMembership} m where m.user_id=${login.userId} and m.company_id<>${ctx.companyId})`,
        message:
          'This account requires a different recovery process. Contact support.',
      }),
      versionGuard(ctx, hrPerson, person),
      versionGuard(ctx, hrMembership, member),
      guard({
        table: account,
        column: 'id',
        where: eq(account.id, credential.id),
        require: before
          ? eq(account.password, before)
          : sql`${account.password} is null`,
        message: 'Password changed. Please sign in again.',
      }),
      q
        .update(account)
        .set({ password: passwordHash, updatedAt: new Date() })
        .where(eq(account.id, credential.id)),
      q
        .update(hrEmployeeLogin)
        .set({ requiresPasswordChange: true })
        .where(eq(hrEmployeeLogin.id, login.id)),
      q.delete(session).where(eq(session.userId, login.userId)),
      p.idempotencyKey &&
        employeeResetReceiptInsert(q, ctx, p.idempotencyKey, fingerprint, {
          personId: person.id,
          employeeNumber: login.employeeNumber,
          requiresPasswordChange: true,
        }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'person',
          entityId: person.id,
          personId: person.id,
          action: 'person.employeeLogin.reset',
          reason: p.reason,
          before: {
            employeeNumber: login.employeeNumber,
            requiresPasswordChange: login.requiresPasswordChange,
          },
          after: {
            employeeNumber: login.employeeNumber,
            requiresPasswordChange: true,
            sessionsRevoked: true,
          },
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (error) {
    const prior = await replay();
    if (prior) return prior;
    throw error;
  }
  return {
    personId: person.id,
    employeeNumber: login.employeeNumber,
    initialPassword,
    requiresPasswordChange: true,
    alreadyIssued: false,
  };
}

export async function searchLoginCompanies(search: string) {
  const query = z.string().trim().min(2).max(80).parse(search);
  const pattern = `%${query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
  return db()
    .select({
      id: hrCompany.id,
      name: hrCompany.name,
      code: hrCompanyLogin.publicCode,
    })
    .from(hrCompanyLogin)
    .innerJoin(hrCompany, eq(hrCompany.id, hrCompanyLogin.companyId))
    .where(
      and(
        eq(hrCompanyLogin.enabled, true),
        sql`(${hrCompany.name} like ${pattern} escape '\\' or ${hrCompanyLogin.publicCode} like ${pattern} escape '\\')`
      )
    )
    .orderBy(hrCompany.name, hrCompany.id)
    .limit(10);
}

export async function resolveEmployeeLogin(companyId: string, number: string) {
  const parsed = employeeNumberSchema.safeParse(number);
  if (!parsed.success) return null;
  const [company] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, companyId))
    .limit(1);
  if (!company) return null;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: company.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [row] = await db()
    .select({
      loginId: hrEmployeeLogin.id,
      companyId: hrEmployeeLogin.companyId,
      userId: hrEmployeeLogin.userId,
      employeeNumber: hrEmployeeLogin.employeeNumber,
      managedAccount: hrEmployeeLogin.managedAccount,
      requiresPasswordChange: hrEmployeeLogin.requiresPasswordChange,
    })
    .from(hrEmployeeLogin)
    .innerJoin(
      hrCompanyLogin,
      and(
        eq(hrCompanyLogin.companyId, hrEmployeeLogin.companyId),
        eq(hrCompanyLogin.enabled, true)
      )
    )
    .innerJoin(
      hrMembership,
      and(
        eq(hrMembership.companyId, hrEmployeeLogin.companyId),
        eq(hrMembership.userId, hrEmployeeLogin.userId),
        eq(hrMembership.personId, hrEmployeeLogin.personId),
        eq(hrMembership.active, true)
      )
    )
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrEmployeeLogin.personId),
        eq(hrPerson.companyId, hrEmployeeLogin.companyId),
        eq(hrPerson.personnelCode, hrEmployeeLogin.employeeNumber),
        eq(hrPerson.status, 'active')
      )
    )
    .innerJoin(
      user,
      and(eq(user.id, hrEmployeeLogin.userId), eq(user.type, 'user'))
    )
    .where(
      and(
        eq(hrEmployeeLogin.companyId, companyId),
        eq(hrEmployeeLogin.employeeNumber, parsed.data),
        employmentAttendanceCondition(
          { companyId },
          hrEmployeeLogin.personId,
          today
        )
      )
    );
  return row ?? null;
}

export async function requiresEmployeePasswordChange(userId: string) {
  const rows = await db()
    .select({ id: hrEmployeeLogin.id })
    .from(hrEmployeeLogin)
    .where(
      and(
        eq(hrEmployeeLogin.userId, userId),
        eq(hrEmployeeLogin.requiresPasswordChange, true)
      )
    )
    .limit(1);
  return rows.length > 0;
}

export async function changeEmployeePassword(
  userId: string,
  currentSessionId: string,
  input: unknown
) {
  const p = z
    .object({
      companyId: z.string().min(1).max(100).optional(),
      currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(12).max(128),
    })
    .strict()
    .parse(input);
  if (p.currentPassword === p.newPassword)
    throw new HrError('Choose a different password.');
  const boundCompanyId = getTenantRequestBinding()?.companyId;
  if (p.companyId) assertTenantCompany(p.companyId);
  const selectedCompanyId = boundCompanyId ?? p.companyId;
  const candidates = await db()
    .select({ login: hrEmployeeLogin })
    .from(hrEmployeeLogin)
    .innerJoin(
      hrCompanyLogin,
      and(
        eq(hrCompanyLogin.companyId, hrEmployeeLogin.companyId),
        eq(hrCompanyLogin.enabled, true)
      )
    )
    .innerJoin(
      hrMembership,
      and(
        eq(hrMembership.companyId, hrEmployeeLogin.companyId),
        eq(hrMembership.userId, userId),
        eq(hrMembership.personId, hrEmployeeLogin.personId),
        eq(hrMembership.active, true)
      )
    )
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, hrEmployeeLogin.companyId),
        eq(hrPerson.id, hrEmployeeLogin.personId),
        eq(hrPerson.personnelCode, hrEmployeeLogin.employeeNumber),
        eq(hrPerson.status, 'active')
      )
    )
    .innerJoin(user, and(eq(user.id, userId), eq(user.type, 'user')))
    .where(
      and(
        eq(hrEmployeeLogin.userId, userId),
        selectedCompanyId
          ? eq(hrEmployeeLogin.companyId, selectedCompanyId)
          : undefined
      )
    )
    .limit(2);
  // Older callers have no company selector. Preserve their single-eligible
  // relationship, but never silently switch a multi-company login to another one.
  if (candidates.length !== 1) throw invalidCredentials();
  const login = candidates[0].login;
  if (
    !login ||
    !(await resolveEmployeeLogin(login.companyId, login.employeeNumber))
  )
    throw invalidCredentials();
  const ctx = await getContext(userId, login.companyId);
  if (ctx.personId !== login.personId) throw invalidCredentials();
  const [credential] = await db()
    .select()
    .from(account)
    .where(
      and(eq(account.userId, userId), eq(account.providerId, 'credential'))
    );
  if (
    !credential?.password ||
    !(await verifyPassword({
      hash: credential.password,
      password: p.currentPassword,
    }))
  )
    throw invalidCredentials();
  const passwordHash = await hashPassword(p.newPassword);
  await atomic((q) => [
    permissionGuard(ctx),
    guard({
      table: hrCompany,
      column: 'id',
      where: eq(hrCompany.id, login.companyId),
      require: and(
        sql`exists (select 1 from ${hrEmployeeLogin} where ${hrEmployeeLogin.id} = ${login.id} and ${hrEmployeeLogin.companyId} = ${login.companyId} and ${hrEmployeeLogin.userId} = ${userId} and ${hrEmployeeLogin.personId} = ${login.personId} and ${hrEmployeeLogin.employeeNumber} = ${login.employeeNumber})`,
        sql`exists (select 1 from ${hrCompanyLogin} where ${hrCompanyLogin.companyId} = ${login.companyId} and ${hrCompanyLogin.enabled} = 1)`,
        sql`exists (select 1 from ${hrPerson} where ${hrPerson.id} = ${login.personId} and ${hrPerson.companyId} = ${login.companyId} and ${hrPerson.personnelCode} = ${login.employeeNumber} and ${hrPerson.status} = 'active')`,
        // Recheck the authenticated session at commit, after password hashing.
        // SQLite/D1 expose second-granularity time here, so reject the last
        // partial second rather than allowing a session that may have expired.
        sql`exists (select 1 from ${session} where ${session.id} = ${currentSessionId} and ${session.userId} = ${userId} and ${session.expiresAt} > unixepoch('now') * 1000 + 999)`,
        sql`exists (select 1 from ${account} where ${account.id} = ${credential.id} and ${account.userId} = ${userId} and ${account.password} = ${credential.password})`
      )!,
      message: 'Employee access changed. Please sign in again.',
    }),
    guard({
      table: account,
      column: 'id',
      where: eq(account.id, credential.id),
      require: eq(account.password, credential.password!),
      message: 'Password changed. Please sign in again.',
    }),
    q
      .update(account)
      .set({ password: passwordHash, updatedAt: new Date() })
      .where(eq(account.id, credential.id)),
    q
      .update(hrEmployeeLogin)
      .set({ requiresPasswordChange: false })
      .where(eq(hrEmployeeLogin.userId, userId)),
    q
      .delete(session)
      .where(and(eq(session.userId, userId), ne(session.id, currentSessionId))),
  ]);
  return { companyId: login.companyId };
}

export async function allowEmployeeAuth(
  scope: string,
  key: string,
  limit: number,
  windowMs: number,
  time = Date.now()
) {
  const id = createHash('sha256').update(`${scope}:${key}`).digest('hex');
  await db()
    .delete(hrLoginThrottle)
    .where(lt(hrLoginThrottle.expiresAt, time - windowMs));
  const [bucket] = await db()
    .insert(hrLoginThrottle)
    .values({ id, count: 1, expiresAt: time + windowMs })
    .onConflictDoUpdate({
      target: hrLoginThrottle.id,
      set: {
        count: sql`case when ${hrLoginThrottle.expiresAt}<=${time} then 1 else ${hrLoginThrottle.count}+1 end`,
        expiresAt: sql`case when ${hrLoginThrottle.expiresAt}<=${time} then ${time + windowMs} else ${hrLoginThrottle.expiresAt} end`,
      },
    })
    .returning({ count: hrLoginThrottle.count });
  return bucket.count <= limit;
}
