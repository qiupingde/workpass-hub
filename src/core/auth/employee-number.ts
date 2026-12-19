import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

import { assertTenantCompany } from '@/core/tenant-domains/scope';
import {
  allowEmployeeAuth,
  resolveEmployeeLogin,
} from '@/modules/hr/core/employee-login';
import { getClientIpFromCtx } from '@/lib/cookie';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';

const credentialsError = () =>
  new APIError('UNAUTHORIZED', {
    message: 'Company, employee number or password is incorrect.',
  });

/** HR-issued identities are verified by HR credentials, never by a fictitious email verification. */
export function employeeNumberAuth() {
  return {
    id: 'hr-employee-number',
    endpoints: {
      employeeNumberSignIn: createAuthEndpoint(
        '/sign-in/employee-number',
        {
          method: 'POST',
          body: z
            .object({
              companyId: z.string().min(1).max(100),
              employeeNumber: z.string().min(1).max(80),
              password: z.string().min(1).max(128),
            })
            .strict(),
        },
        async (ctx) => {
          const p = ctx.body;
          try {
            assertTenantCompany(p.companyId);
          } catch {
            throw new APIError('FORBIDDEN', {
              message: 'Company access denied',
            });
          }
          // Use one canonical endpoint key for both the public mobile wrapper and direct auth route.
          const limitRequest = new Request(
            `${ctx.context.baseURL}/sign-in/employee-number`,
            { method: 'POST', headers: ctx.headers }
          );
          const ip = getClientIpFromCtx(ctx) || 'unknown';
          if (
            enforceMinIntervalRateLimit(limitRequest, {
              intervalMs: 1000,
              keyPrefix: 'hr-employee-sign-in',
            }) ||
            !(await allowEmployeeAuth('login-ip', ip, 60, 60000)) ||
            !(await allowEmployeeAuth(
              'employee',
              `${p.companyId}:${p.employeeNumber.trim().toUpperCase()}`,
              10,
              15 * 60000
            ))
          )
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Too many sign-in attempts. Please try again later.',
            });
          const identity = await resolveEmployeeLogin(
            p.companyId,
            p.employeeNumber
          );
          if (!identity) {
            await ctx.context.password.hash(p.password);
            throw credentialsError();
          }
          const user = await ctx.context.internalAdapter.findUserById(
            identity.userId
          );
          const account =
            await ctx.context.internalAdapter.findCredentialAccount(
              identity.userId
            );
          if (!user || !account?.password) {
            await ctx.context.password.hash(p.password);
            throw credentialsError();
          }
          if (
            !(await ctx.context.password.verify({
              hash: account.password,
              password: p.password,
            }))
          )
            throw credentialsError();
          // Existing human accounts retain their web email-verification requirement. Only accounts
          // created atomically by HR are allowed to use this separate identity-verification method.
          if (
            !identity.managedAccount &&
            ctx.context.options.emailAndPassword?.requireEmailVerification &&
            !user.emailVerified
          )
            throw credentialsError();
          const session = await ctx.context.internalAdapter.createSession(
            user.id,
            false
          );
          if (!session)
            throw new APIError('INTERNAL_SERVER_ERROR', {
              message: 'Unable to create a sign-in session.',
            });
          // A password reset may have completed after verification but before session creation.
          // Recheck after the session exists: later resets will revoke this session normally.
          const currentCredential =
            await ctx.context.internalAdapter.findCredentialAccount(user.id);
          if (
            !currentCredential ||
            currentCredential.id !== account.id ||
            currentCredential.password !== account.password
          ) {
            await ctx.context.internalAdapter.deleteSession(session.token);
            throw credentialsError();
          }
          const current = await resolveEmployeeLogin(
            p.companyId,
            p.employeeNumber
          );
          if (!current || current.userId !== identity.userId) {
            await ctx.context.internalAdapter.deleteSession(session.token);
            throw credentialsError();
          }
          await setSessionCookie(ctx, { session, user }, false);
          return ctx.json({
            companyId: current.companyId,
            requiresPasswordChange: current.requiresPasswordChange,
          });
        }
      ),
    },
  } satisfies BetterAuthPlugin;
}
