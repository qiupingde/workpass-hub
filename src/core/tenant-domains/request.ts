import { timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { envConfigs } from '@/config';
import { hrMembership } from '@/config/db/hr-core-schema';

import {
  getTenantRequestBinding,
  TenantBoundaryError,
  type TenantRequestBinding,
} from './scope';

const reportedOriginProblems = new Set<string>();

/** Deployment origins are exact URL origins, never glob/suffix patterns.
 *
 * A malformed entry (for example the old better-auth dot-suffix `.e2b.app`)
 * is a deployment configuration error: the central/tenant boundary cannot be
 * decided, so every request fails closed with 503. The offending variable and
 * entry are logged once so the operator sees why, instead of a silent 503.
 */
export function centralTenantOrigins(): string[] {
  const values: Array<[source: string, value: string | undefined]> = [
    ['VITE_APP_URL', envConfigs.app_url],
    ['AUTH_URL', envConfigs.auth_url],
    ...(process.env.AUTH_TRUSTED_ORIGINS || '')
      .split(',')
      .map((v) => ['AUTH_TRUSTED_ORIGINS', v] as [string, string]),
    ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS || '')
      .split(',')
      .map((v) => ['BETTER_AUTH_TRUSTED_ORIGINS', v] as [string, string]),
  ];
  return [
    ...new Set(
      values
        .filter(([, v]) => v?.trim())
        .map(([source, value]) => {
          const text = value!.trim();
          const invalid = (reason: string) => {
            const key = `${source}\u0000${text}`;
            if (!reportedOriginProblems.has(key)) {
              reportedOriginProblems.add(key);
              console.error(
                `[tenant-domains] Invalid ${source} entry ${JSON.stringify(text)}: ${reason} ` +
                  'List exact origins such as https://app.example.com; ' +
                  'wildcards and hostname suffixes (".example.com") are not supported. ' +
                  'All requests return 503 until this is fixed.'
              );
            }
            return new TenantBoundaryError(
              'Configure exact application origins.',
              503
            );
          };
          let url: URL;
          try {
            url = new URL(text);
          } catch {
            throw invalid('it is not an absolute URL.');
          }
          if (
            !['https:', 'http:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            url.pathname !== '/' ||
            text.includes('*')
          )
            throw invalid(
              'it must be a bare http(s) origin without wildcard, credentials, path, query or fragment.'
            );
          return url.origin;
        })
    ),
  ];
}

export async function resolveTenantRequest(
  request: Request
): Promise<TenantRequestBinding> {
  const url = new URL(request.url);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new TenantBoundaryError('Invalid request host.', 421);
  const host = request.headers.get('host');
  // The server adapter must preserve the public Host. A forwarded host can never
  // override it. This also detects adapters constructing URL from forged XFH.
  if (host && host.toLowerCase() !== url.host.toLowerCase())
    throw new TenantBoundaryError('Request host does not match its URL.', 421);
  if (centralTenantOrigins().includes(url.origin))
    return { companyId: null, origin: url.origin, hostname: url.hostname };
  if (url.protocol !== 'https:' || url.port || url.hostname.endsWith('.'))
    throw new TenantBoundaryError('This company domain is unavailable.', 421);
  // srvx can derive HTTPS from X-Forwarded-Proto, :scheme, OR an absolute-form
  // request target on a plaintext socket. A Web Request alone cannot prove TLS.
  // Every custom-domain request must therefore arrive through sealed ingress.
  {
    const expected = process.env.TENANT_PROXY_SECRET || '';
    const supplied = request.headers.get('x-workpass-proxy-key') || '';
    const expectedBytes = Buffer.from(expected);
    const suppliedBytes = Buffer.from(supplied);
    if (
      expected.length < 32 ||
      expectedBytes.length !== suppliedBytes.length ||
      !timingSafeEqual(expectedBytes, suppliedBytes)
    )
      throw new TenantBoundaryError(
        'A trusted HTTPS ingress is required for this domain.',
        421
      );
    const forwardedHost = request.headers.get('x-forwarded-host');
    const forwardedProto = request.headers.get('x-forwarded-proto');
    let scheme: string | null = null;
    try {
      // srvx exposes HTTP/2 pseudo headers; standard Web Headers rejects them.
      scheme = request.headers.get(':scheme');
    } catch {
      // Standard Headers cannot carry this adapter-only value.
    }
    if (
      (forwardedHost &&
        forwardedHost.toLowerCase() !== url.host.toLowerCase()) ||
      (forwardedProto && forwardedProto !== 'https') ||
      (scheme && scheme !== 'https')
    )
      throw new TenantBoundaryError(
        'Request proxy metadata does not match its origin.',
        421
      );
  }
  const { findActiveDomain } = await import('@/modules/hr/tenant-domains');
  const domain = await findActiveDomain(url.hostname);
  if (!domain)
    throw new TenantBoundaryError('This company domain is unavailable.', 421);
  return {
    companyId: domain.companyId,
    origin: url.origin,
    hostname: url.hostname,
    domainId: domain.id,
    domainVersion: domain.version,
    verificationExpiresAt: domain.verificationExpiresAt ?? undefined,
  };
}

export function assertTenantWriteOrigin(headers: Headers, origin?: string) {
  const binding = getTenantRequestBinding();
  const allowed = binding?.companyId
    ? [binding.origin]
    : centralTenantOrigins();
  if (!binding && origin && !allowed.includes(origin))
    throw new TenantBoundaryError(
      'This application origin is unavailable.',
      421
    );
  const supplied = headers.get('origin');
  const referer = headers.get('referer');
  let source = supplied;
  if (!source && referer) {
    try {
      source = new URL(referer).origin;
    } catch {
      source = 'invalid';
    }
  }
  if (
    (source && !allowed.includes(source)) ||
    headers.get('sec-fetch-site') === 'cross-site'
  )
    throw new TenantBoundaryError('Cross-origin requests are not allowed.');
  // Native clients have no browser Origin/Fetch Metadata and keep their existing
  // central service. Browser requests cannot omit both Origin and Referer.
  if (
    !source &&
    headers.has('sec-fetch-site') &&
    headers.get('sec-fetch-site') !== 'none'
  )
    throw new TenantBoundaryError('A same-origin request is required.');
}

export function assertTenantAuthCallbacks(
  input: Record<string, unknown> | undefined
) {
  if (!input) return;
  const binding = getTenantRequestBinding();
  const allowed = binding?.companyId
    ? [binding.origin]
    : centralTenantOrigins();
  for (const key of [
    'callbackURL',
    'redirectTo',
    'errorCallbackURL',
    'newUserCallbackURL',
  ]) {
    const value = input[key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || /[\\\u0000-\u0020]/.test(value))
      throw new TenantBoundaryError('Invalid authentication callback.');
    if (value.startsWith('/') && !value.startsWith('//')) continue;
    let target: URL;
    try {
      target = new URL(value);
    } catch {
      throw new TenantBoundaryError('Invalid authentication callback.');
    }
    if (target.username || target.password || !allowed.includes(target.origin))
      throw new TenantBoundaryError(
        'Authentication callbacks must stay on this application origin.'
      );
  }
}

/** Recovery tokens and account identities are global Better Auth resources.
 * Keep those email flows at the operator's central origin, rather than sending
 * another tenant's reset/verification link through a customer-owned hostname.
 */
export function assertTenantAuthEndpoint(path: string | undefined) {
  if (!getTenantRequestBinding()?.companyId) return;
  if (
    /^\/(?:request-password-reset|reset-password|send-verification-email|verify-email|change-email|sign-up)(?:\/|$)/.test(
      path || ''
    )
  )
    throw new TenantBoundaryError(
      'Use the central application for account recovery and registration.'
    );
}

export async function assertTenantUser(userId: string) {
  const binding = getTenantRequestBinding();
  if (!binding?.companyId) return;
  const [membership] = await db()
    .select({ id: hrMembership.id })
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, binding.companyId),
        eq(hrMembership.userId, userId),
        eq(hrMembership.active, true)
      )
    )
    .limit(1);
  if (!membership) throw new TenantBoundaryError('Company access denied');
}

export function assertTenantRequestPath(request: Request) {
  if (!getTenantRequestBinding()?.companyId) return;
  // TanStack matches route paths case-insensitively. Apply the same spelling
  // semantics before checking central-only paths, including locale prefixes.
  const pathname = new URL(request.url).pathname
    .toLowerCase()
    .replace(/^\/(?:zh|ta|bn|my|th|hi|ms)(?=\/)/, '');
  // Platform administration and integrations belong to the central entry.
  if (
    /^\/(?:admin|api\/(?:admin|payment|apikeys))(?:\/|$)/.test(pathname) ||
    /^\/api\/hr\/(?:agent|agent-file|integrations|notifications-webhook)(?:\/|$)/.test(
      pathname
    )
  )
    throw new TenantBoundaryError(
      'Use the central application for this operation.'
    );
}
