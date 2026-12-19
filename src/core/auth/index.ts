import { createHash, createHmac } from 'node:crypto';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { oneTap } from 'better-auth/plugins';

import { db } from '@/core/db';
import { isCloudflareWorker, TCP_PROVIDERS } from '@/core/db/runtime';
import type { EmailProvider } from '@/core/email';
import { CloudflareEmailProvider } from '@/core/email/cloudflare';
import { ResendProvider } from '@/core/email/resend';
import { VerifyEmail } from '@/core/email/templates/verify-email';
import {
  assertTenantAuthCallbacks,
  assertTenantAuthEndpoint,
  assertTenantUser,
  assertTenantWriteOrigin,
  centralTenantOrigins,
} from '@/core/tenant-domains/request';
import { getTenantRequestBinding } from '@/core/tenant-domains/scope';
import { AUTH_SECRET_PLACEHOLDER, envConfigs } from '@/config';
import * as schema from '@/config/db/schema';
import { getAllConfigs } from '@/modules/config/service';
import { isManagedEmployeeEmail } from '@/modules/hr/core/staff-accounts';
import { getUuid } from '@/lib/hash';

import { employeeNumberAuth } from './employee-number';

function assertProductionAuthSecret() {
  // Only enforce at runtime in production.
  if (process.env.NODE_ENV !== 'production') return;
  const secret = envConfigs.auth_secret;
  if (!secret || secret === AUTH_SECRET_PLACEHOLDER) {
    throw new Error(
      'AUTH_SECRET is missing or still set to the development placeholder. ' +
        'Generate one with `openssl rand -base64 32` and set it before serving traffic.'
    );
  }
}

const recentVerificationEmailSentAt = new Map<string, number>();
const VERIFICATION_EMAIL_MIN_INTERVAL_MS = 60_000;

function getDatabaseProvider(provider: string): 'sqlite' | 'pg' | 'mysql' {
  switch (provider) {
    case 'sqlite':
    case 'turso':
    case 'd1':
      return 'sqlite';
    case 'postgresql':
    case 'postgres':
      return 'pg';
    case 'mysql':
      return 'mysql';
    default:
      throw new Error(`Unsupported database provider for auth: ${provider}`);
  }
}

// workerd forbids reusing TCP sockets across requests ("Cannot perform I/O on
// behalf of a different request"). drizzleAdapter(db()) bakes the postgres/
// mysql client in at construction, so a cached auth instance makes an OAuth
// callback query `verification` with the initiating request's client —
// better-auth swallows the error as please_restart_the_process. Rebuild per
// request on Workers; db() hands out that request's own client there.

const canCacheAuthInstance = !(
  isCloudflareWorker && TCP_PROVIDERS.includes(envConfigs.database_provider)
);

let authInstance: any;
let socialConfigsSignature = '';
let emailEnabledLoaded = true;
let emailVerificationEnabledLoaded = false;

function getSocialProviders(configs: Record<string, string>) {
  const providers: Record<string, any> = {};

  if (configs.google_client_id && configs.google_client_secret) {
    providers.google = {
      clientId: configs.google_client_id,
      clientSecret: configs.google_client_secret,
      // Accounts are provisioned by administrators; OAuth may only sign in
      // an account that already exists.
      disableSignUp: true,
    };
  }

  if (configs.github_client_id && configs.github_client_secret) {
    providers.github = {
      clientId: configs.github_client_id,
      clientSecret: configs.github_client_secret,
      // Accounts are provisioned by administrators; OAuth may only sign in
      // an account that already exists.
      disableSignUp: true,
    };
  }

  return providers;
}

function getSocialSignature(configs: Record<string, string>) {
  return [
    configs.google_client_id || '',
    configs.google_client_secret || '',
    configs.github_client_id || '',
    configs.github_client_secret || '',
    // Including the one-tap flag here so toggling it without changing
    // credentials still rebuilds authInstance (which owns the plugin list).
    configs.google_one_tap_enabled || '',
  ].join('|');
}

/**
 * Build the configured email provider from admin settings.
 * Returns null if the chosen provider is not fully configured.
 */
function getEmailProvider(
  configs: Record<string, string>
): { provider: EmailProvider; from: string } | null {
  const selected = configs.email_provider || 'resend';

  if (selected === 'cloudflare') {
    const apiToken = configs.cloudflare_email_api_token;
    const accountId = configs.cloudflare_email_account_id;
    const from = configs.cloudflare_email_sender_email;
    if (!apiToken || !accountId || !from) return null;
    return {
      provider: new CloudflareEmailProvider({
        apiToken,
        accountId,
        defaultFrom: from,
      }),
      from,
    };
  }

  // Default: resend
  const apiKey = configs.resend_api_key;
  const from = configs.resend_sender_email;
  if (!apiKey || !from) return null;
  return { provider: new ResendProvider({ apiKey, defaultFrom: from }), from };
}

/** Check whether email sending is available for the selected provider */
function isEmailConfigured(configs: Record<string, string>): boolean {
  return getEmailProvider(configs) !== null;
}

function getAuthPlugins(configs: Record<string, string> | undefined) {
  if (!configs) return [];
  const plugins: any[] = [];
  if (configs.google_client_id && configs.google_one_tap_enabled === 'true') {
    plugins.push(oneTap());
  }
  return plugins;
}

export function getAuth(configs?: Record<string, string>) {
  assertProductionAuthSecret();
  const binding = getTenantRequestBinding();
  // Rebuild if any social provider credential changed
  if (configs) {
    const nextSignature = getSocialSignature(configs);
    if (nextSignature !== socialConfigsSignature) {
      authInstance = null;
      socialConfigsSignature = nextSignature;
    }
  }

  // Rebuild if the email-auth flag changed
  if (configs) {
    const nextEmailEnabled = configs.email_auth_enabled !== 'false';
    if (nextEmailEnabled !== emailEnabledLoaded) {
      authInstance = null;
      emailEnabledLoaded = nextEmailEnabled;
    }
  }

  // Rebuild if the email-verification flag changed
  if (configs) {
    const nextVerificationEnabled =
      configs.email_verification_enabled === 'true' &&
      isEmailConfigured(configs);
    if (nextVerificationEnabled !== emailVerificationEnabledLoaded) {
      authInstance = null;
      emailVerificationEnabledLoaded = nextVerificationEnabled;
    }
  }

  if (authInstance && !binding) return authInstance;

  const socialProviders = configs ? getSocialProviders(configs) : {};
  const emailAndPasswordEnabled = configs
    ? configs.email_auth_enabled !== 'false'
    : true;
  const emailVerificationEnabled = configs
    ? configs.email_verification_enabled === 'true' &&
      isEmailConfigured(configs)
    : false;
  const appName = configs?.app_name || envConfigs.app_name;
  const appUrl = configs?.app_url || envConfigs.app_url;
  const authUrl =
    binding?.origin || configs?.auth_url || envConfigs.auth_url || appUrl;
  const tenantCookieKey = binding?.companyId
    ? createHash('sha256')
        .update(`${binding.domainId}:${binding.hostname}`)
        .digest('hex')
        .slice(0, 24)
    : null;

  const instance = betterAuth({
    appName,
    baseURL: authUrl,
    // Domain-bound signatures stop copied cookies/state from being replayed on
    // another tenant, even when both domains use the same authentication DB.
    secret: tenantCookieKey
      ? createHmac('sha256', envConfigs.auth_secret)
          .update(`workpass-tenant:${tenantCookieKey}`)
          .digest('hex')
      : envConfigs.auth_secret,
    trustedOrigins: binding?.companyId
      ? [binding.origin]
      : centralTenantOrigins(),
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // HR-issued employee accounts must use the employee-number sign-in,
        // which enforces company login, active person and employment checks.
        if (
          ctx.path === '/sign-in/email' &&
          isManagedEmployeeEmail(String(ctx.body?.email ?? ''))
        )
          throw new APIError('FORBIDDEN', {
            message:
              'Employee accounts sign in with their company and employee number.',
          });
        try {
          assertTenantAuthEndpoint(ctx.path);
          if (ctx.method !== 'GET')
            assertTenantWriteOrigin(new Headers(ctx.headers), binding?.origin);
          // Better Auth also merges BETTER_AUTH_TRUSTED_ORIGINS. Enforce the
          // narrower company boundary for HTTP AND direct auth.api calls.
          assertTenantAuthCallbacks(ctx.body);
          assertTenantAuthCallbacks(
            ctx.query as Record<string, unknown> | undefined
          );
        } catch (error) {
          if (error instanceof APIError) throw error;
          throw new APIError('FORBIDDEN', {
            message:
              (error as Error).message ===
              'Use the central application for account recovery and registration.'
                ? (error as Error).message
                : 'Authentication origin or callback is not allowed.',
          });
        }
      }),
    },
    database: drizzleAdapter(db(), {
      provider: getDatabaseProvider(envConfigs.database_provider),
      schema,
    }),
    socialProviders,
    rateLimit: {
      customRules: {
        // A signed-cookie read, called on every page load. Many workers share
        // one IP (dormitory or site Wi-Fi), so the per-IP default would sign
        // them out with 429s. Sign-in and other writes keep their limits.
        '/get-session': false,
      },
    },
    plugins: [...getAuthPlugins(configs), employeeNumberAuth()],
    account: {
      accountLinking: {
        // Never attach an OAuth sign-in to a password account whose email was
        // never proven: otherwise anyone could pre-register a victim's email,
        // wait for them to "Sign in with Google", and keep the password.
        // (The better-auth default since 1.7; pinned so it can't regress.)
        requireLocalEmailVerified: true,
      },
    },
    user: {
      additionalFields: {
        utmSource: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        ip: { type: 'string', input: false, required: false, defaultValue: '' },
        locale: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        utmCampaign: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        utmTerm: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        utmMedium: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        utmContent: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        referrer: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
        country: {
          type: 'string',
          input: false,
          required: false,
          defaultValue: '',
        },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (sessionData) => {
            try {
              await assertTenantUser(sessionData.userId);
            } catch {
              throw new APIError('FORBIDDEN', {
                message: 'Company access denied',
              });
            }
          },
        },
      },
      user: {
        create: {
          before: async () => {
            // Defence in depth behind disableSignUp: no better-auth flow
            // (email, OAuth, one-tap, plugins) may create an account.
            // Administrators provision accounts directly in the database
            // (modules/hr/core/staff-accounts.ts, employee-login.ts).
            throw new APIError('FORBIDDEN', {
              message:
                'Accounts are created by an administrator. Please contact your company administrator.',
            });
          },
        },
      },
    },
    advanced: {
      database: { generateId: () => getUuid() },
      trustedProxyHeaders: false,
      disableOriginCheck: false,
      disableCSRFCheck: false,
      crossSubDomainCookies: { enabled: false },
      ...(tenantCookieKey
        ? {
            cookiePrefix: `workpass-tenant-${tenantCookieKey}`,
            useSecureCookies: true,
          }
        : {}),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
    },
    emailAndPassword: {
      enabled: emailAndPasswordEnabled,
      // No public registration: the platform super admin creates companies
      // and their first admin, company admins create staff accounts and HR
      // issues employee-number logins (see modules/hr/core/staff-accounts.ts).
      disableSignUp: true,
      requireEmailVerification: emailVerificationEnabled,
      autoSignIn: !emailVerificationEnabled,
      sendResetPassword: async ({ user, url }) => {
        const all = await getAllConfigs();
        const emailCtx = getEmailProvider(all);
        if (!emailCtx) {
          console.error(
            '[auth] sendResetPassword: No email provider configured'
          );
          return;
        }
        const appName = all.app_name || envConfigs.app_name;
        const greeting = user.name ? `Hi ${user.name},` : 'Hi,';
        const result = await emailCtx.provider.sendEmail({
          to: user.email,
          subject: `Reset your ${appName} password`,
          text: `${greeting}\n\nYou recently requested to reset your password for ${appName}. Use the link below to choose a new one:\n\n${url}\n\nThis link will expire in 1 hour. If you didn't request a password reset, you can safely ignore this email.`,
          html: `<p>${greeting}</p>
<p>You recently requested to reset your password for <strong>${appName}</strong>. Click the link below to choose a new one:</p>
<p><a href="${url}">Reset your password</a></p>
<p>This link will expire in 1 hour. If you didn't request a password reset, you can safely ignore this email.</p>`,
        });
        if (!result.success) {
          console.error('[auth] sendResetPassword failed:', result.error);
        }
      },
    },
    ...(emailVerificationEnabled
      ? {
          emailVerification: {
            sendOnSignUp: false,
            sendOnSignIn: false,
            autoSignInAfterVerification: true,
            expiresIn: 60 * 60 * 24,
            sendVerificationEmail: async ({
              user,
              url,
            }: {
              user: any;
              url: string;
              token: string;
            }) => {
              try {
                const key = String(user?.email || '').toLowerCase();
                const now = Date.now();
                const last = recentVerificationEmailSentAt.get(key) || 0;
                if (key && now - last < VERIFICATION_EMAIL_MIN_INTERVAL_MS) {
                  return;
                }
                if (key) {
                  recentVerificationEmailSentAt.set(key, now);
                }

                const all = await getAllConfigs();
                const emailCtx = getEmailProvider(all);
                if (!emailCtx) {
                  console.error(
                    '[auth] sendVerificationEmail: No email provider configured'
                  );
                  return;
                }
                const appName = all.app_name || envConfigs.app_name;
                // Email clients don't render SVG <img>; only embed a raster logo,
                // otherwise fall back to the text brand in the template.
                const rawLogo = all.app_logo || '';
                const logo = /\.svg(\?|#|$)/i.test(rawLogo) ? '' : rawLogo;
                const logoUrl = logo.startsWith('http')
                  ? logo
                  : logo
                    ? `${all.app_url || appUrl || ''}${logo.startsWith('/') ? '' : '/'}${logo}`
                    : undefined;
                const result = await emailCtx.provider.sendEmail({
                  to: user.email,
                  subject: `Verify your email - ${appName}`,
                  react: VerifyEmail({ appName, logoUrl, url }),
                });
                if (!result.success) {
                  console.error(
                    '[auth] sendVerificationEmail failed:',
                    result.error
                  );
                }
              } catch (e) {
                console.error('[auth] sendVerificationEmail error:', e);
              }
            },
          },
        }
      : {}),
    logger: { disabled: true },
  } satisfies BetterAuthOptions);

  if (canCacheAuthInstance && !binding) authInstance = instance;
  return instance;
}
