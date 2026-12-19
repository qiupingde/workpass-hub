// Administrator-provisioned staff accounts. There is no public sign-up:
// - the platform super admin creates a company together with its first admin
//   (provisionCompany, /admin/companies);
// - a company admin creates HR, caseworker, finance and foreman accounts
//   (member.createAccount in the members tab);
// - employees keep their HR-issued employee-number logins (employee-login.ts).
// Every new account gets a generated initial password, shown once to the
// creator, and must change it before any HR request is served.
import { randomBytes } from 'node:crypto';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrMembership, hrStaffAccount } from '@/config/db/hr-core-schema';
import { account, session, user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { createCompany } from './company';
import { HrError, now } from './context';

/** Roles a company admin may create a fresh staff account for. */
export const STAFF_ROLES = [
  'admin',
  'hr',
  'caseworker',
  'finance',
  'foreman',
] as const;

const MANAGED_EMPLOYEE_DOMAIN = '@employee.workpass.invalid';
export function isManagedEmployeeEmail(email: string) {
  return email.trim().toLowerCase().endsWith(MANAGED_EMPLOYEE_DOMAIN);
}

export function newInitialPassword() {
  // 16 base64url chars (96 bits) plus a fixed suffix that satisfies the
  // 12-character minimum and mixed-character expectations.
  return `S${randomBytes(12).toString('base64url')}7!`;
}

const staffIdentity = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.email().max(254),
  })
  .strict();

async function findAccountByEmail(email: string) {
  const [row] = await db()
    .select({ id: user.id, type: user.type, email: user.email })
    .from(user)
    .where(eq(user.email, email));
  return row;
}

/**
 * Insert user + credential + staff marker in one atomic write. Returns the
 * created user id and the one-time initial password.
 */
async function insertStaffAccount(
  createdBy: string,
  identity: { name: string; email: string }
) {
  const email = identity.email.trim().toLowerCase();
  if (isManagedEmployeeEmail(email))
    throw new HrError('This email address is reserved.', 400);
  if (await findAccountByEmail(email))
    throw new HrError(
      'An account with this email already exists. Add it as an existing member instead.',
      409
    );
  const userId = getUuid();
  const initialPassword = newInitialPassword();
  const passwordHash = await hashPassword(initialPassword);
  const t = new Date();
  try {
    await atomic((q) => [
      q.insert(user).values({
        id: userId,
        name: identity.name.trim(),
        email,
        // An administrator vouches for the address; there is no sign-up flow
        // that could have pre-claimed it.
        emailVerified: true,
        type: 'user',
        createdAt: t,
        updatedAt: t,
      }),
      q.insert(account).values({
        id: getUuid(),
        accountId: userId,
        providerId: 'credential',
        userId,
        password: passwordHash,
        createdAt: t,
        updatedAt: t,
      }),
      q.insert(hrStaffAccount).values({
        userId,
        requiresPasswordChange: true,
        createdBy,
        createdAt: now(),
      }),
    ]);
  } catch (error) {
    if (await findAccountByEmail(email))
      throw new HrError(
        'An account with this email already exists. Add it as an existing member instead.',
        409
      );
    throw error;
  }
  return { userId, email, initialPassword };
}

/** Undo insertStaffAccount when the follow-up (membership/company) failed. */
async function removeUnusedStaffAccount(userId: string) {
  const memberships = await db()
    .select({ id: hrMembership.id })
    .from(hrMembership)
    .where(eq(hrMembership.userId, userId))
    .limit(1);
  if (memberships.length) return; // it got attached after all; keep it
  await atomic((q) => [
    q.delete(session).where(eq(session.userId, userId)),
    q.delete(account).where(eq(account.userId, userId)),
    q.delete(hrStaffAccount).where(eq(hrStaffAccount.userId, userId)),
    q.delete(user).where(eq(user.id, userId)),
  ]);
}

/**
 * Company admin creates a brand-new staff account and adds it to the company
 * through the regular member.save rules (role ceiling, binding guards, audit).
 */
export async function createStaffMember(
  ctx: HrContext,
  data: unknown,
  saveMember: (input: Record<string, unknown>) => Promise<unknown>
) {
  const p = staffIdentity
    .extend({ role: z.enum(STAFF_ROLES) })
    .strict()
    .parse(data);
  const created = await insertStaffAccount(ctx.userId, p);
  try {
    const member = await saveMember({ email: created.email, role: p.role });
    return {
      member,
      userId: created.userId,
      email: created.email,
      initialPassword: created.initialPassword,
    };
  } catch (error) {
    await removeUnusedStaffAccount(created.userId).catch(() => {});
    throw error;
  }
}

const companyInput = z
  .object({
    name: z.string().trim().min(1).max(160),
    uen: z.string().trim().max(60).default(''),
    cpfNumber: z.string().trim().max(80).default(''),
    admin: staffIdentity,
  })
  .strict();

/**
 * Platform super admin creates a company and its first admin. An existing
 * person account can be made the admin; otherwise a new staff account with a
 * one-time initial password is created.
 */
export async function provisionCompany(actorUserId: string, data: unknown) {
  const p = companyInput.parse(data);
  const email = p.admin.email.trim().toLowerCase();
  const existing = await findAccountByEmail(email);
  if (existing && (existing.type === 'api' || isManagedEmployeeEmail(email)))
    throw new HrError('This account cannot administer a company.', 400);
  const created = existing
    ? null
    : await insertStaffAccount(actorUserId, { ...p.admin, email });
  const ownerId = existing?.id ?? created!.userId;
  try {
    const company = await createCompany(
      ownerId,
      { name: p.name, uen: p.uen, cpfNumber: p.cpfNumber },
      { provisionedBy: actorUserId }
    );
    return {
      companyId: company.id,
      admin: {
        userId: ownerId,
        email,
        created: !!created,
        initialPassword: created?.initialPassword ?? null,
      },
    };
  } catch (error) {
    if (created) await removeUnusedStaffAccount(created.userId).catch(() => {});
    throw error;
  }
}

export async function requiresStaffPasswordChange(userId: string) {
  const rows = await db()
    .select({ userId: hrStaffAccount.userId })
    .from(hrStaffAccount)
    .where(
      and(
        eq(hrStaffAccount.userId, userId),
        eq(hrStaffAccount.requiresPasswordChange, true)
      )
    )
    .limit(1);
  return rows.length > 0;
}

/** Replace the initial password; ends every other session of the account. */
export async function changeStaffPassword(
  userId: string,
  currentSessionId: string,
  input: unknown
) {
  const p = z
    .object({
      currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(12).max(128),
    })
    .strict()
    .parse(input);
  if (p.currentPassword === p.newPassword)
    throw new HrError('Choose a different password.');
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
    throw new HrError('The current password is incorrect.', 400);
  const passwordHash = await hashPassword(p.newPassword);
  await atomic((q) => [
    guard({
      table: account,
      column: 'id',
      where: eq(account.id, credential.id),
      require: and(
        eq(account.password, credential.password!),
        sql`exists (select 1 from ${session} where ${session.id} = ${currentSessionId} and ${session.userId} = ${userId} and ${session.expiresAt} > unixepoch('now') * 1000 + 999)`
      )!,
      message: 'Password changed. Please sign in again.',
    }),
    q
      .update(account)
      .set({ password: passwordHash, updatedAt: new Date() })
      .where(eq(account.id, credential.id)),
    q
      .update(hrStaffAccount)
      .set({ requiresPasswordChange: false })
      .where(eq(hrStaffAccount.userId, userId)),
    q
      .delete(session)
      .where(and(eq(session.userId, userId), ne(session.id, currentSessionId))),
  ]);
  return { changed: true };
}

/** Which of these users still hold an unchanged initial password. */
export async function pendingInitialPasswords(userIds: string[]) {
  if (!userIds.length) return new Set<string>();
  const rows = await db()
    .select({ userId: hrStaffAccount.userId })
    .from(hrStaffAccount)
    .where(
      and(
        inArray(hrStaffAccount.userId, userIds),
        eq(hrStaffAccount.requiresPasswordChange, true)
      )
    );
  return new Set(rows.map((r: { userId: string }) => r.userId));
}
