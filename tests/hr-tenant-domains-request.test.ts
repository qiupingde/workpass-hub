import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { IncomingMessage } from 'node:http';
import { createRequire, registerHooks } from 'node:module';
import { Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { hashPassword } from 'better-auth/crypto';
import { eq, sql } from 'drizzle-orm';

// Every record and credential below is synthetic. No production environment is
// loaded, no DNS query is issued, and this test does not claim TLS acceptance.
const workRoot = resolve('work');
await mkdir(workRoot, { recursive: true });
const directory = await mkdtemp(join(workRoot, 'tenant-domains-request-'));
// During parallel catalog authoring, opt-in English-only security tests can
// resolve six absent JSON resources to the existing English catalog. This does
// not alter product files, auth behavior or assertions, and is NOT i18n evidence.
if (process.env.G_AUTH_TEST_ENGLISH_CATALOGS === '1') {
  const catalogRoot = pathToFileURL(`${resolve('messages')}/`).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const candidate = new URL(
        specifier,
        context.parentURL || pathToFileURL(`${process.cwd()}/`).href
      );
      if (
        candidate.href.startsWith(catalogRoot) &&
        /\/(bn|hi|ms|my|ta|th)\.json$/.test(candidate.href) &&
        !existsSync(candidate)
      )
        return nextResolve(new URL('en.json', catalogRoot).href, context);
      return nextResolve(specifier, context);
    },
  });
  console.info(
    'English-only catalog fallback enabled for absent locale resources; no multilingual acceptance claimed.'
  );
}
const databasePath = join(directory, 'isolated.db');
const central = 'http://localhost:3000';
const alpha = 'https://alpha.request-qa.com';
const beta = 'https://beta.request-qa.com';
const proxySecret = 'synthetic-ingress-secret-at-least-thirty-two-characters';
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${databasePath.replaceAll('\\', '/')}`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-isolated-domain-request-test-secret-only',
  AUTH_URL: central,
  VITE_APP_URL: central,
  AUTH_TRUSTED_ORIGINS: '',
  BETTER_AUTH_TRUSTED_ORIGINS: '',
  TENANT_PROXY_SECRET: proxySecret,
});
const migrationDirectory = resolve('migrations/d1');
let bootstrap = createClient({ url: process.env.DATABASE_URL! });
for (const name of (await readdir(migrationDirectory)).sort()) {
  if (/^\d{4}.*\.sql$/.test(name) && Number(name.slice(0, 4)) <= 17)
    await bootstrap.executeMultiple(
      await readFile(join(migrationDirectory, name), 'utf8')
    );
}
bootstrap.close();
await copyFile(databasePath, join(directory, 'before-domain-migrations.db'));
bootstrap = createClient({ url: process.env.DATABASE_URL! });
for (const name of [
  '0019_hr_tenant_domains.sql',
  '0020_tenant_templates.sql',
  '0021_company_organization.sql',
])
  await bootstrap.executeMultiple(
    await readFile(join(migrationDirectory, name), 'utf8')
  );
bootstrap.close();

const { db } = await import('../src/core/db');
const { atomic, guard, AtomicGuardError } =
  await import('../src/core/db/atomic');
const { user, account } = await import('../src/config/db/schema');
const { hrCompany, hrMembership, hrPerson, hrCompanyLogin, hrEmployeeLogin } =
  await import('../src/config/db/hr-core-schema');
const { hrTenantDomain } =
  await import('../src/config/db/hr-tenant-domains-schema');
const { getAuth } = await import('../src/core/auth');
const { getDbConfigs, saveConfigs } =
  await import('../src/modules/config/service');
const { getContext, getCompanies, permissionGuard } =
  await import('../src/modules/hr/core/context');
const {
  centralTenantOrigins,
  resolveTenantRequest,
  assertTenantWriteOrigin,
  assertTenantAuthCallbacks,
  assertTenantRequestPath,
} = await import('../src/core/tenant-domains/request');
const {
  runWithTenantRequestBinding,
  getTenantRequestBinding,
  assertTenantCompany,
  assertCentralTenantEntry,
} = await import('../src/core/tenant-domains/scope');
const { tenantDomainGuardPredicate } =
  await import('../src/core/tenant-domains/guard');
after(() => db().$client.close());

const time = Date.now();
const password = 'Synthetic-password-for-domain-test-72!';
const passwordHash = await hashPassword(password);
for (const id of [
  'employee-a',
  'employee-b',
  'dual',
  'outsider',
  'initial-a',
  'dual-employee',
]) {
  await db()
    .insert(user)
    .values({
      id,
      name: id,
      email: `${id}@request-qa.invalid`,
      emailVerified: true,
    });
  await db()
    .insert(account)
    .values({
      id: `credential-${id}`,
      accountId: id,
      userId: id,
      providerId: 'credential',
      password: passwordHash,
    });
}
for (const suffix of ['a', 'b']) {
  const companyId = `company-${suffix}`;
  await db()
    .insert(hrCompany)
    .values({
      id: companyId,
      name: `Request QA ${suffix.toUpperCase()}`,
      createdAt: time,
      updatedAt: time,
    });
  await db()
    .insert(hrCompanyLogin)
    .values({
      companyId,
      publicCode: `REQUEST-${suffix.toUpperCase()}`,
      enabled: true,
      updatedAt: time,
    });
  await db()
    .insert(hrMembership)
    .values({
      id: `dual-${suffix}`,
      companyId,
      userId: 'dual',
      role: 'admin',
      active: true,
      createdAt: time,
      updatedAt: time,
    });
  const personId = `person-${suffix}`,
    employeeId = `employee-${suffix}`;
  await db()
    .insert(hrPerson)
    .values({
      id: personId,
      companyId,
      personnelCode: 'EMP001',
      fullName: `QA employee ${suffix}`,
      status: 'active',
      createdBy: 'dual',
      createdAt: time,
      updatedAt: time,
    });
  await db()
    .insert(hrMembership)
    .values({
      id: `member-${suffix}`,
      companyId,
      userId: employeeId,
      personId,
      role: 'employee',
      active: true,
      createdAt: time,
      updatedAt: time,
    });
  await db()
    .insert(hrEmployeeLogin)
    .values({
      id: `login-${suffix}`,
      companyId,
      personId,
      userId: employeeId,
      employeeNumber: 'EMP001',
      managedAccount: true,
      createdBy: 'dual',
      createdAt: time,
    });
  await db()
    .insert(hrTenantDomain)
    .values({
      id: `domain-${suffix}`,
      companyId,
      hostname: new URL(suffix === 'a' ? alpha : beta).hostname,
      status: 'enabled',
      challenge: `synthetic-${suffix}`,
      challengeExpiresAt: time + 86400000,
      verifiedAt: time - 1000,
      verificationExpiresAt: time + 86400000,
      createdBy: 'dual',
      createdAt: time,
      updatedAt: time,
    });
}
await db().insert(hrPerson).values({
  id: 'person-initial',
  companyId: 'company-a',
  personnelCode: 'EMPINIT',
  fullName: 'Initial password QA',
  status: 'active',
  createdBy: 'dual',
  createdAt: time,
  updatedAt: time,
});
await db().insert(hrMembership).values({
  id: 'member-initial',
  companyId: 'company-a',
  userId: 'initial-a',
  personId: 'person-initial',
  role: 'employee',
  active: true,
  createdAt: time,
  updatedAt: time,
});
await db().insert(hrEmployeeLogin).values({
  id: 'login-initial',
  companyId: 'company-a',
  personId: 'person-initial',
  userId: 'initial-a',
  employeeNumber: 'EMPINIT',
  managedAccount: true,
  requiresPasswordChange: true,
  createdBy: 'dual',
  createdAt: time,
});
for (const status of ['pending', 'verified', 'disabled', 'expired'])
  await db()
    .insert(hrTenantDomain)
    .values({
      id: status,
      companyId: 'company-a',
      hostname: `${status}.request-qa.com`,
      status: status === 'expired' ? 'enabled' : status,
      challenge: 'synthetic-pending',
      challengeExpiresAt: time + 86400000,
      verifiedAt: status === 'pending' ? null : time - 1000,
      verificationExpiresAt:
        status === 'pending'
          ? null
          : status === 'expired'
            ? time - 1
            : time + 86400000,
      createdBy: 'dual',
      createdAt: time,
      updatedAt: time,
    });

let sequence = 0;
function request(
  origin: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
) {
  return new Request(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-real-ip': `198.51.${Math.floor(++sequence / 250)}.${(sequence % 250) + 1}`,
      ...(origin === central ? {} : { 'x-workpass-proxy-key': proxySecret }),
      ...(body === undefined
        ? {}
        : { 'content-type': 'application/json', origin }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function scoped<T>(req: Request, work: () => Promise<T> | T) {
  return runWithTenantRequestBinding(await resolveTenantRequest(req), work);
}
async function authRequest(
  origin: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<Response> {
  const req = request(origin, `/api/auth${path}`, body, headers);
  return scoped(req, async () => getAuth(await getDbConfigs()).handler(req));
}
function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}
async function sessionAt(origin: string, cookie: string) {
  const req = request(origin, '/api/auth/get-session', undefined, { cookie });
  return scoped(req, () => getAuth().api.getSession({ headers: req.headers }));
}
async function expectStatus(response: Response, expected: number) {
  if (response.status !== expected) {
    const payload = await response
      .clone()
      .json()
      .catch(() => ({}));
    assert.equal(
      response.status,
      expected,
      JSON.stringify({
        status: response.status,
        code: payload.code,
        message: payload.message,
      })
    );
  }
}
const status = (expected: number) => (error: unknown) =>
  (error as { status?: number }).status === expected;
// Keep these lazy so missing shared translation inputs produce explicit wrapper
// test failures without preventing the independent auth/request checks running.
const employeeSignIn = async (req: Request) =>
  (await import('../src/server/hr/employee-auth')).employeeSignIn(req);
const employeeChangePassword = async (req: Request) =>
  (await import('../src/server/hr/employee-auth')).employeeChangePassword(req);
const loginCompanies = async (req: Request) =>
  (await import('../src/server/hr/employee-auth')).loginCompanies(req);
const authenticatedUser = async (req: Request, write = false) =>
  (await import('../src/server/hr/http')).authenticatedUser(req, write);

test('request routing accepts only central or active verified exact domains', async () => {
  assert.equal(
    (await resolveTenantRequest(request(central, '/'))).companyId,
    null
  );
  assert.equal(
    (await resolveTenantRequest(request(alpha, '/'))).companyId,
    'company-a'
  );
  assert.equal(
    (await resolveTenantRequest(request(beta, '/'))).companyId,
    'company-b'
  );
  for (const origin of [
    'https://unknown.request-qa.com',
    'http://alpha.request-qa.com',
    `${alpha}:8443`,
    'https://alpha.request-qa.com.',
    ...['pending', 'verified', 'disabled', 'expired'].map(
      (value) => `https://${value}.request-qa.com`
    ),
  ])
    await assert.rejects(
      resolveTenantRequest(request(origin, '/')),
      status(421),
      origin
    );
  await assert.rejects(
    resolveTenantRequest(
      request(alpha, '/', undefined, { host: new URL(beta).host })
    ),
    status(421)
  );
});

test('forwarded host and protocol require sealed ingress and cannot replace the Request host', async () => {
  await assert.rejects(
    resolveTenantRequest(
      request(alpha, '/', undefined, {
        host: new URL(alpha).host,
        'x-forwarded-host': new URL(beta).host,
        'x-forwarded-proto': 'https',
        forwarded: `host=${new URL(beta).host};proto=https`,
      })
    ),
    status(421)
  );
  await assert.rejects(
    resolveTenantRequest(
      request('http://unknown.request-qa.com', '/', undefined, {
        'x-forwarded-host': new URL(alpha).host,
        'x-forwarded-proto': 'https',
      })
    ),
    status(421)
  );
  process.env.TENANT_PROXY_SECRET =
    'synthetic-ingress-secret-at-least-thirty-two-characters';
  try {
    const headers = {
      host: new URL(alpha).host,
      'x-forwarded-host': new URL(alpha).host,
      'x-forwarded-proto': 'https',
      'x-workpass-proxy-key': process.env.TENANT_PROXY_SECRET,
    };
    assert.equal(
      (await resolveTenantRequest(request(alpha, '/', undefined, headers)))
        .companyId,
      'company-a'
    );
    await assert.rejects(
      resolveTenantRequest(
        request(alpha, '/', undefined, {
          ...headers,
          'x-forwarded-host': new URL(beta).host,
        })
      ),
      status(421)
    );
    await assert.rejects(
      resolveTenantRequest(
        request(alpha, '/', undefined, {
          ...headers,
          'x-workpass-proxy-key': 'wrong-key',
        })
      ),
      status(421)
    );
    await assert.rejects(
      resolveTenantRequest(
        request(alpha, '/', undefined, {
          ...headers,
          'x-forwarded-proto': 'http',
        })
      ),
      status(421)
    );
  } finally {
    process.env.TENANT_PROXY_SECRET = proxySecret;
  }
  // This tests the Request boundary. The Node adapter/ingress protocol policy is
  // separately documented because it can construct Request.url from headers.
});

test('deployment origins reject wildcard and malformed entries', () => {
  for (const value of [
    '.request-qa.com',
    'https://*.request-qa.com',
    'https://good.request-qa.com/path',
    'https://user:pass@good.request-qa.com',
    'https://good.request-qa.com?other',
  ]) {
    process.env.AUTH_TRUSTED_ORIGINS = value;
    try {
      assert.throws(() => centralTenantOrigins(), status(503));
    } finally {
      process.env.AUTH_TRUSTED_ORIGINS = '';
    }
  }
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = 'https://*.request-qa.com';
  try {
    assert.throws(() => centralTenantOrigins(), status(503));
  } finally {
    process.env.BETTER_AUTH_TRUSTED_ORIGINS = '';
  }
});

test('a dot-suffix trusted origin is a reported configuration error, not a silent 503', async () => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.join(' '));
  process.env.AUTH_TRUSTED_ORIGINS =
    'https://good.request-qa.com,.e2b-like.app';
  try {
    for (let attempt = 0; attempt < 3; attempt++)
      assert.throws(() => centralTenantOrigins(), status(503));
    await assert.rejects(
      resolveTenantRequest(new Request('https://good.request-qa.com/')),
      status(503)
    );
  } finally {
    console.error = original;
    process.env.AUTH_TRUSTED_ORIGINS = '';
  }
  const reports = logged.filter((line) => line.includes('.e2b-like.app'));
  assert.equal(reports.length, 1, 'reported once, not on every request');
  assert.match(reports[0], /AUTH_TRUSTED_ORIGINS/);
  assert.match(reports[0], /hostname suffixes/);
  assert.ok(!logged.some((line) => line.includes('good.request-qa.com')));
});

test('request scope stays isolated across interleaved company requests', async () => {
  assert.equal(getTenantRequestBinding(), undefined);
  const results = await Promise.all(
    [alpha, beta, central].map(async (origin) =>
      scoped(request(origin, '/'), async () => {
        await new Promise((done) =>
          setTimeout(done, origin === alpha ? 12 : 2)
        );
        return getTenantRequestBinding()?.origin;
      })
    )
  );
  assert.deepEqual(results, [alpha, beta, central]);
  assert.equal(getTenantRequestBinding(), undefined);
});

test('central switching remains authorized while custom contexts cannot select another company', async () => {
  await scoped(request(central, '/'), async () => {
    assert.deepEqual(
      (await getCompanies('dual'))
        .map((item: { id: string }) => item.id)
        .sort(),
      ['company-a', 'company-b']
    );
    assert.equal(
      (await getContext('dual', 'company-b')).companyId,
      'company-b'
    );
    assert.doesNotThrow(assertCentralTenantEntry);
  });
  await scoped(request(alpha, '/'), async () => {
    assert.equal(
      (await getContext('dual', 'company-a')).companyId,
      'company-a'
    );
    await assert.rejects(getContext('dual', 'company-b'), status(403));
    assert.deepEqual(
      (await getCompanies('dual')).map((item: { id: string }) => item.id),
      ['company-a']
    );
    assert.throws(() => assertTenantCompany('company-b'), status(403));
    assert.throws(assertCentralTenantEntry, status(403));
    await assert.rejects(getContext('outsider', 'company-a'), status(403));
  });
});

test('custom domains reject platform operations and preserve HR paths', async () => {
  await scoped(request(alpha, '/'), () => {
    for (const path of [
      '/admin',
      '/api/admin/users',
      '/api/payment/checkout',
      '/api/apikeys',
      '/api/hr/agent',
      '/api/hr/notifications-webhook',
      '/zh/admin',
      '/ADMIN',
      '/api/Admin/users/',
      '/API/Payment/checkout',
      '/api/APIKEYS',
      '/api/hr/Agent',
      '/API/hr/Agent-File',
      '/api/hr/INTEGRATIONS',
      '/api/hr/Notifications-Webhook',
      '/ta/API/admin/users/',
    ])
      assert.throws(
        () => assertTenantRequestPath(request(alpha, path)),
        status(403)
      );
    for (const path of [
      '/hr',
      '/api/hr/workspace',
      '/api/hr/payslip',
      '/api/hr/documents',
      '/api/auth/get-session',
    ])
      assert.doesNotThrow(() => assertTenantRequestPath(request(alpha, path)));
  });
  await scoped(request(central, '/'), () =>
    assert.doesNotThrow(() =>
      assertTenantRequestPath(request(central, '/admin'))
    )
  );
});

test('central-only boundaries agree with actual case-insensitive routes after locale rewriting', async () => {
  const { createRootRoute, createRouter } =
    await import('@tanstack/react-router');
  const { Route: integrationsRoute } =
    await import('../src/routes/api/hr/integrations');
  const { Route: adminUsersRoute } =
    await import('../src/routes/api/admin/users/index');
  const { deLocalizeUrl } = await import('../src/paraglide/runtime.js');
  const rootRoute = createRootRoute();
  integrationsRoute.update({
    id: '/api/hr/integrations',
    path: '/api/hr/integrations',
    getParentRoute: () => rootRoute,
  } as any);
  adminUsersRoute.update({
    id: '/api/admin/users/',
    path: '/api/admin/users/',
    getParentRoute: () => rootRoute,
  } as any);
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      integrationsRoute,
      adminUsersRoute,
    ] as any),
  });
  for (const prefix of ['', '/zh', '/bn', '/ms', '/th', '/hi', '/my', '/ta']) {
    for (const [path, route] of [
      ['/api/hr/integrations', integrationsRoute],
      ['/API/hr/integrations', integrationsRoute],
      ['/api/hr/Integrations', integrationsRoute],
      ['/api/admin/users/', adminUsersRoute],
      ['/API/admin/users/', adminUsersRoute],
      ['/api/Admin/users/', adminUsersRoute],
    ] as const) {
      const pathWithLocale = prefix + path;
      const rewritten = deLocalizeUrl(new URL(alpha + pathWithLocale)).pathname;
      const match = router.getMatchedRoutes(rewritten);
      assert.equal(match.foundRoute, route, pathWithLocale);
      assert.equal(match.routeParams['**'], undefined, pathWithLocale);
      assert.equal(
        typeof (route.options as any).server.handlers.GET,
        'function'
      );
      await scoped(request(alpha, '/'), () =>
        assert.throws(
          () => assertTenantRequestPath(request(alpha, pathWithLocale)),
          status(403)
        )
      );
      await scoped(request(central, '/'), () =>
        assert.doesNotThrow(() =>
          assertTenantRequestPath(request(central, pathWithLocale))
        )
      );
    }
  }
  // These spellings do not exactly match the protected route. Do not decode
  // arbitrary path bytes or reinterpret the unsupported /en prefix ourselves.
  for (const path of ['/a%70i/admin/users/', '/en/api/admin/users/']) {
    const match = router.getMatchedRoutes(
      deLocalizeUrl(new URL(alpha + path)).pathname
    );
    assert.ok(!match.foundRoute || match.routeParams['**'] !== undefined);
  }
});

test('write Origin and callbacks are exact within a custom company binding', async () => {
  await scoped(request(alpha, '/'), () => {
    assert.doesNotThrow(() =>
      assertTenantWriteOrigin(new Headers({ origin: alpha }))
    );
    assert.doesNotThrow(() => assertTenantWriteOrigin(new Headers()));
    for (const headers of [
      { origin: beta },
      { origin: central },
      { origin: 'null' },
      { referer: `${beta}/hr` },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-origin' },
    ] as Record<string, string>[])
      assert.throws(
        () => assertTenantWriteOrigin(new Headers(headers)),
        status(403)
      );
    for (const callbackURL of ['/hr', `${alpha}/hr`])
      assert.doesNotThrow(() => assertTenantAuthCallbacks({ callbackURL }));
    for (const callbackURL of [
      `${beta}/hr`,
      `${central}/hr`,
      '//evil.request-qa.com',
      '/\\evil.request-qa.com',
      'javascript:alert(1)',
    ])
      assert.throws(
        () => assertTenantAuthCallbacks({ callbackURL }),
        status(403)
      );
  });
});

test('domain guard rolls back a write when a resolved domain is disabled or changed', async () => {
  const req = request(alpha, '/');
  const binding = await resolveTenantRequest(req);
  const oldName = (
    await db().select().from(hrCompany).where(eq(hrCompany.id, 'company-a'))
  )[0].name;
  await db()
    .update(hrTenantDomain)
    .set({ status: 'disabled', version: 2 })
    .where(eq(hrTenantDomain.id, 'domain-a'));
  try {
    await assert.rejects(
      runWithTenantRequestBinding(binding, () =>
        atomic((q) => [
          guard({
            table: hrCompany,
            column: 'id',
            where: eq(hrCompany.id, 'company-a'),
            require: tenantDomainGuardPredicate('company-a')!,
            message: 'Domain changed',
          }),
          q
            .update(hrCompany)
            .set({ name: 'must roll back' })
            .where(eq(hrCompany.id, 'company-a')),
        ])
      ),
      AtomicGuardError
    );
    await assert.rejects(resolveTenantRequest(req), status(421));
    assert.equal(
      (
        await db().select().from(hrCompany).where(eq(hrCompany.id, 'company-a'))
      )[0].name,
      oldName
    );
  } finally {
    await db()
      .update(hrTenantDomain)
      .set({ status: 'enabled', version: 1 })
      .where(eq(hrTenantDomain.id, 'domain-a'));
  }
});

test('existing permission guards include domain revocation before commit', async () => {
  const binding = await resolveTenantRequest(request(alpha, '/'));
  const context = await runWithTenantRequestBinding(binding, () =>
    getContext('dual', 'company-a')
  );
  await db()
    .update(hrTenantDomain)
    .set({ status: 'disabled', version: 2 })
    .where(eq(hrTenantDomain.id, 'domain-a'));
  try {
    await assert.rejects(
      runWithTenantRequestBinding(binding, () =>
        atomic((q) => [
          permissionGuard(context),
          q
            .update(hrCompany)
            .set({ version: sql`${hrCompany.version} + 1` })
            .where(eq(hrCompany.id, 'company-a')),
        ])
      ),
      AtomicGuardError
    );
  } finally {
    await db()
      .update(hrTenantDomain)
      .set({ status: 'enabled', version: 1 })
      .where(eq(hrTenantDomain.id, 'domain-a'));
  }
});

test('employee login is bound to company on wrapper and direct auth endpoint', async () => {
  const req = request(alpha, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'EMP001',
    password,
  });
  const wrapped = await scoped(req, () => employeeSignIn(req));
  assert.equal(wrapped.status, 403);
  const direct = await authRequest(alpha, '/sign-in/employee-number', {
    companyId: 'company-b',
    employeeNumber: 'EMP001',
    password,
  });
  assert.equal(direct.status, 403);
  assert.equal(cookies(direct), '');
  const valid = await authRequest(alpha, '/sign-in/employee-number', {
    companyId: 'company-a',
    employeeNumber: 'EMP001',
    password,
  });
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).companyId, 'company-a');
  assert.equal((await sessionAt(alpha, cookies(valid)))?.user.id, 'employee-a');
});

test('real Better Auth cookies are secure host-only and signatures cannot cross tenant or central origins', async () => {
  const responses = await Promise.all(
    [alpha, beta, central].map((origin) =>
      authRequest(origin, '/sign-in/email', {
        email: 'dual@request-qa.invalid',
        password,
        callbackURL: '/hr',
      })
    )
  );
  for (const response of responses) await expectStatus(response, 200);
  const [cookieA, cookieB, cookieCentral] = responses.map(cookies);
  for (const response of responses.slice(0, 2)) {
    const token = response.headers
      .getSetCookie()
      .find((value) => value.includes('.session_token='));
    assert.ok(token);
    assert.match(token, /; Secure/i);
    assert.match(token, /; HttpOnly/i);
    assert.match(token, /; SameSite=Lax/i);
    assert.match(token, /; Path=\//i);
    assert.doesNotMatch(token, /; Domain=/i);
  }
  for (const [origin, cookie] of [
    [alpha, cookieA],
    [beta, cookieB],
    [central, cookieCentral],
  ])
    assert.equal((await sessionAt(origin, cookie))?.user.id, 'dual');
  assert.equal(await sessionAt(beta, cookieA), null);
  assert.equal(await sessionAt(central, cookieA), null);
  assert.equal(await sessionAt(alpha, cookieCentral), null);
  const nameA = cookieA.split('=')[0],
    nameB = cookieB.split('=')[0];
  assert.notEqual(nameA, nameB);
  assert.equal(await sessionAt(beta, cookieA.replace(nameA, nameB)), null);
  const signedOut = await authRequest(
    alpha,
    '/sign-out',
    {},
    { cookie: cookieA }
  );
  assert.equal(signedOut.status, 200);
  assert.ok(
    signedOut.headers
      .getSetCookie()
      .some(
        (value) => value.startsWith(`${nameA}=`) && /Max-Age=0/i.test(value)
      )
  );
  assert.equal(await sessionAt(alpha, cookieA), null);
  assert.equal((await sessionAt(beta, cookieB))?.user.id, 'dual');
});

test('real auth rejects foreign Origin and callback even with NODE_ENV=test and extra trusted origin', async () => {
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = beta;
  try {
    for (const origin of [beta, central, 'null']) {
      const denied = await authRequest(
        alpha,
        '/sign-in/email',
        { email: 'dual@request-qa.invalid', password },
        { origin }
      );
      assert.equal(denied.status, 403);
      assert.equal(cookies(denied), '');
    }
    for (const callbackURL of [
      `${beta}/hr`,
      '//evil.request-qa.com',
      `${central}/hr`,
    ]) {
      const denied = await authRequest(alpha, '/sign-in/email', {
        email: 'dual@request-qa.invalid',
        password,
        callbackURL,
      });
      assert.equal(denied.status, 403);
    }
  } finally {
    process.env.BETTER_AUTH_TRUSTED_ORIGINS = '';
  }
  const positive = await authRequest(alpha, '/sign-in/email', {
    email: 'dual@request-qa.invalid',
    password,
    callbackURL: `${alpha}/hr`,
  });
  await expectStatus(positive, 200);
});

test('noreferrer browser session reads succeed centrally and on a bound domain', async () => {
  const navigation = {
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    'sec-fetch-user': '?1',
    accept: 'text/html',
  };
  const issued = new Map<string, string>();
  for (const origin of [central, alpha]) {
    const signed = await authRequest(origin, '/sign-in/email', {
      email: 'dual@request-qa.invalid',
      password,
    });
    await expectStatus(signed, 200);
    issued.set(origin, cookies(signed));
    for (const metadata of [
      navigation,
      { ...navigation, 'sec-fetch-site': 'none' },
      { ...navigation, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
    ]) {
      const req = request(origin, '/api/hr/payslip', undefined, {
        cookie: cookies(signed),
        ...metadata,
      });
      assert.equal(req.headers.has('origin'), false);
      assert.equal(req.headers.has('referer'), false);
      assert.equal(
        (await scoped(req, () => authenticatedUser(req))).id,
        'dual'
      );
    }
    const anonymous = request(
      origin,
      '/api/hr/documents',
      undefined,
      navigation
    );
    await assert.rejects(
      scoped(anonymous, () => authenticatedUser(anonymous)),
      status(401)
    );
  }
  for (const [origin, foreignCookie] of [
    [alpha, issued.get(central)!],
    [central, issued.get(alpha)!],
    [beta, issued.get(alpha)!],
  ]) {
    const req = request(origin, '/api/hr/documents', undefined, {
      cookie: foreignCookie,
      ...navigation,
    });
    await assert.rejects(
      scoped(req, () => authenticatedUser(req)),
      status(401)
    );
  }
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, 'dual-a'));
  try {
    const req = request(alpha, '/api/hr/documents', undefined, {
      cookie: issued.get(alpha)!,
      ...navigation,
    });
    await assert.rejects(
      scoped(req, () => authenticatedUser(req)),
      status(403)
    );
  } finally {
    await db()
      .update(hrMembership)
      .set({ active: true })
      .where(eq(hrMembership.id, 'dual-a'));
  }
  const initial = await authRequest(alpha, '/sign-in/email', {
    email: 'initial-a@request-qa.invalid',
    password,
  });
  await expectStatus(initial, 200);
  const initialRead = request(alpha, '/api/hr/documents', undefined, {
    cookie: cookies(initial),
    ...navigation,
  });
  await assert.rejects(
    scoped(initialRead, () => authenticatedUser(initialRead)),
    status(403)
  );
  for (const [origin, cookie] of issued) {
    await expectStatus(
      await authRequest(origin, '/sign-out', {}, { cookie }),
      200
    );
    const revoked = request(origin, '/api/hr/documents', undefined, {
      cookie,
      ...navigation,
    });
    await assert.rejects(
      scoped(revoked, () => authenticatedUser(revoked)),
      status(401)
    );
  }
  await expectStatus(
    await authRequest(alpha, '/sign-out', {}, { cookie: cookies(initial) }),
    200
  );
});

test('explicit internal session GET preserves outer writes and undefined auth mutation guards', async () => {
  for (const origin of [central, alpha]) {
    const signed = await authRequest(origin, '/sign-in/email', {
      email: 'dual@request-qa.invalid',
      password,
    });
    await expectStatus(signed, 200);
    for (const source of [
      { 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-site': 'cross-site' },
      { origin: beta },
      { origin: 'null' },
      { referer: `${beta}/hr` },
    ]) {
      const req = request(
        origin,
        '/api/hr/workspace',
        {},
        { cookie: cookies(signed) }
      );
      req.headers.delete('origin');
      for (const [key, value] of Object.entries(source))
        req.headers.set(key, value);
      await assert.rejects(
        scoped(req, () => authenticatedUser(req, true)),
        status(403)
      );
      // A direct auth mutation with no method must still be protected by its hook.
      await assert.rejects(
        scoped(req, () =>
          getAuth().api.signInEmail({
            headers: req.headers,
            body: { email: 'dual@request-qa.invalid', password },
          })
        ),
        (error: unknown) =>
          (error as { statusCode?: number }).statusCode === 403
      );
    }
    for (const native of [false, true]) {
      const req = request(
        origin,
        '/api/hr/workspace',
        {},
        { cookie: cookies(signed) }
      );
      if (native) req.headers.delete('origin');
      else req.headers.set('sec-fetch-site', 'same-origin');
      assert.equal(
        (await scoped(req, () => authenticatedUser(req, true))).id,
        'dual'
      );
    }
    await expectStatus(
      await authRequest(origin, '/sign-out', {}, { cookie: cookies(signed) }),
      200
    );
  }
});

test('domain membership is enforced on session creation and after revocation', async () => {
  const outsider = await authRequest(alpha, '/sign-in/email', {
    email: 'outsider@request-qa.invalid',
    password,
  });
  assert.equal(outsider.status, 403);
  assert.equal(cookies(outsider), '');
  const signed = await authRequest(alpha, '/sign-in/email', {
    email: 'dual@request-qa.invalid',
    password,
  });
  await expectStatus(signed, 200);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, 'dual-a'));
  try {
    const req = request(alpha, '/api/hr/workspace', undefined, {
      cookie: cookies(signed),
    });
    await assert.rejects(
      scoped(req, () => authenticatedUser(req)),
      status(403)
    );
  } finally {
    await db()
      .update(hrMembership)
      .set({ active: true })
      .where(eq(hrMembership.id, 'dual-a'));
  }
});

test('company directory is restricted on custom domains and remains searchable centrally', async () => {
  const customRequest = request(
    alpha,
    '/api/hr/mobile/login-companies?search=Request'
  );
  const custom = await scoped(customRequest, () =>
    loginCompanies(customRequest)
  );
  assert.equal(custom.status, 200);
  assert.deepEqual(
    (await custom.json()).data.items.map((item: { id: string }) => item.id),
    ['company-a']
  );
  const centralRequest = request(
    central,
    '/api/hr/mobile/login-companies?search=Request'
  );
  const all = await scoped(centralRequest, () =>
    loginCompanies(centralRequest)
  );
  assert.deepEqual(
    (await all.json()).data.items.map((item: { id: string }) => item.id).sort(),
    ['company-a', 'company-b']
  );
});

test('initial employee password can change only through its valid bound session', async () => {
  const signInRequest = request(alpha, '/api/hr/mobile/sign-in', {
    companyId: 'company-a',
    employeeNumber: 'EMPINIT',
    password,
  });
  const signed = await scoped(signInRequest, () =>
    employeeSignIn(signInRequest)
  );
  assert.equal(signed.status, 200);
  assert.equal((await signed.json()).data.requiresPasswordChange, true);
  const changeRequest = request(
    alpha,
    '/api/hr/mobile/change-password',
    {
      currentPassword: password,
      newPassword: 'New-synthetic-domain-password-924!',
    },
    { cookie: cookies(signed) }
  );
  const changed = await scoped(changeRequest, () =>
    employeeChangePassword(changeRequest)
  );
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.companyId, 'company-a');
  const wrongHostRequest = request(
    beta,
    '/api/hr/mobile/change-password',
    {
      currentPassword: password,
      newPassword: 'Another-synthetic-password-741!',
    },
    { cookie: cookies(signed) }
  );
  const denied = await scoped(wrongHostRequest, () =>
    employeeChangePassword(wrongHostRequest)
  );
  assert.equal(denied.status, 401);
});

test('central native employee login without browser Origin retains the company and cookie flow', async () => {
  const req = request(central, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'EMP001',
    password,
  });
  req.headers.delete('origin');
  const signed = await scoped(req, () => employeeSignIn(req));
  assert.equal(signed.status, 200);
  assert.equal((await signed.json()).data.companyId, 'company-b');
  assert.equal(
    (await sessionAt(central, cookies(signed)))?.user.id,
    'employee-b'
  );
});

test('real private-file handlers reject foreign company query and multipart bodies before reading files', async () => {
  const signed = await authRequest(alpha, '/sign-in/email', {
    email: 'dual@request-qa.invalid',
    password,
  });
  await expectStatus(signed, 200);
  const cookie = cookies(signed);
  const routes = [
    ['documents', (await import('../src/routes/api/hr/documents')).Route],
    [
      'onboarding-file',
      (await import('../src/routes/api/hr/onboarding-file')).Route,
    ],
    [
      'attendance-files',
      (await import('../src/routes/api/hr/attendance-files')).Route,
    ],
  ] as const;
  for (const [path, route] of routes) {
    const handlers = (route.options as any).server.handlers;
    const req = request(
      alpha,
      `/api/hr/${path}?companyId=company-b&id=synthetic-missing&draftId=synthetic-missing`,
      undefined,
      { cookie }
    );
    const denied = await scoped(req, () => handlers.GET({ request: req }));
    assert.equal(denied.status, 403, path);
    assert.match(denied.headers.get('cache-control') || '', /no-store/);
    const form = new FormData();
    form.set('companyId', 'company-b');
    const upload = new Request(`${alpha}/api/hr/${path}`, {
      method: 'POST',
      headers: {
        origin: alpha,
        cookie,
        'x-real-ip': `192.0.2.${++sequence}`,
        'x-workpass-proxy-key': proxySecret,
      },
      body: form,
    });
    const uploadDenied = await scoped(upload, () =>
      handlers.POST({ request: upload })
    );
    assert.equal(uploadDenied.status, 403, `${path} multipart`);
  }
});

test('public login-domain metadata uses only the bound company and hides unpublished directories', async () => {
  const { GET } = await import('../src/routes/api/hr/login-domain');
  const req = request(alpha, '/api/hr/login-domain?companyId=company-b');
  const response = await scoped(req, () => GET({ request: req }));
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get('cache-control') || '',
    /private, no-store/
  );
  assert.equal(response.headers.get('vary'), 'Host');
  assert.deepEqual((await response.json()).data, {
    bound: true,
    company: { id: 'company-a', name: 'Request QA A', publicCode: 'REQUEST-A' },
  });
  await db()
    .update(hrCompanyLogin)
    .set({ enabled: false })
    .where(eq(hrCompanyLogin.companyId, 'company-a'));
  try {
    const hidden = await scoped(req, () => GET({ request: req }));
    assert.deepEqual((await hidden.json()).data, {
      bound: true,
      company: null,
    });
  } finally {
    await db()
      .update(hrCompanyLogin)
      .set({ enabled: true })
      .where(eq(hrCompanyLogin.companyId, 'company-a'));
  }
  const centralRequest = request(
    central,
    '/api/hr/login-domain?companyId=company-a'
  );
  const unbound = await scoped(centralRequest, () =>
    GET({ request: centralRequest })
  );
  assert.deepEqual((await unbound.json()).data, {
    bound: false,
    company: null,
  });
});

test('employee wrapper preserves configured email verification for existing unmanaged accounts', async () => {
  await saveConfigs({
    email_auth_enabled: 'true',
    email_verification_enabled: 'true',
    email_provider: 'resend',
    resend_api_key: 'synthetic-test-provider-never-used',
    resend_sender_email: 'qa@request-qa.invalid',
  });
  await db()
    .update(user)
    .set({ emailVerified: false })
    .where(eq(user.id, 'employee-a'));
  await db()
    .update(hrEmployeeLogin)
    .set({ managedAccount: false })
    .where(eq(hrEmployeeLogin.id, 'login-a'));
  try {
    const req = request(alpha, '/api/hr/mobile/sign-in', {
      companyId: 'company-a',
      employeeNumber: 'EMP001',
      password,
    });
    const denied = await scoped(req, () => employeeSignIn(req));
    assert.equal(denied.status, 401);
    assert.equal(cookies(denied), '');
    // HR-issued managed identities intentionally use HR verification. Neither
    // employee-number path sends mail, even though a fake provider is configured.
    await db()
      .update(hrEmployeeLogin)
      .set({ managedAccount: true })
      .where(eq(hrEmployeeLogin.id, 'login-a'));
    const managedReq = request(alpha, '/api/hr/mobile/sign-in', {
      companyId: 'company-a',
      employeeNumber: 'EMP001',
      password,
    });
    const managed = await scoped(managedReq, () => employeeSignIn(managedReq));
    assert.equal(managed.status, 200);
    assert.equal(
      (await sessionAt(alpha, cookies(managed)))?.user.id,
      'employee-a'
    );
  } finally {
    await db()
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, 'employee-a'));
    await db()
      .update(hrEmployeeLogin)
      .set({ managedAccount: true })
      .where(eq(hrEmployeeLogin.id, 'login-a'));
    await saveConfigs({
      email_auth_enabled: 'true',
      email_verification_enabled: 'false',
      email_provider: '',
      resend_api_key: '',
      resend_sender_email: '',
    });
  }
});

test('real tenant auth endpoints reject global recovery registration and foreign reset tokens', async () => {
  const attempts: [string, unknown][] = [
    [
      '/request-password-reset',
      { email: 'dual@request-qa.invalid', redirectTo: '/hr' },
    ],
    [
      '/reset-password',
      {
        token: 'synthetic-foreign-reset-token',
        newPassword: 'Synthetic-new-password-384!',
      },
    ],
    [
      '/send-verification-email',
      { email: 'dual@request-qa.invalid', callbackURL: '/hr' },
    ],
    [
      '/change-email',
      { newEmail: 'changed@request-qa.invalid', callbackURL: '/hr' },
    ],
    [
      '/sign-up/email',
      {
        name: 'Cannot create here',
        email: 'new-tenant-signup@request-qa.invalid',
        password,
      },
    ],
  ];
  for (const [path, body] of attempts) {
    const denied = await authRequest(alpha, path, body);
    assert.equal(denied.status, 403, path);
    assert.equal(cookies(denied), '');
  }
  for (const path of [
    '/reset-password/synthetic-foreign-reset-token?callbackURL=%2Fhr',
    '/verify-email?token=synthetic-foreign-verification-token&callbackURL=%2Fhr',
  ]) {
    const denied = await authRequest(alpha, path);
    assert.equal(denied.status, 403, path);
    assert.equal(cookies(denied), '');
  }
  assert.equal(
    (
      await db()
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, 'new-tenant-signup@request-qa.invalid'))
    ).length,
    0
  );
});

test('actual srvx NodeRequest cannot turn plaintext absolute-form or scheme spoofing into trusted ingress', async () => {
  await assert.rejects(
    resolveTenantRequest(
      request(alpha, '/', undefined, { 'x-workpass-proxy-key': '' })
    ),
    status(421)
  );
  const require = createRequire(import.meta.url);
  const fromNitro = createRequire(require.resolve('nitro'));
  const { NodeRequest } = await import(
    pathToFileURL(fromNitro.resolve('srvx/node')).href
  );
  const socket = new Socket();
  try {
    for (const variant of [
      'absolute-form',
      'scheme-header',
      'sealed-scheme-mismatch',
    ]) {
      const incoming = new IncomingMessage(socket);
      incoming.method = 'GET';
      incoming.url = variant === 'scheme-header' ? '/' : `${alpha}/`;
      incoming.headers = { host: new URL(alpha).host };
      if (variant === 'scheme-header') incoming.headers[':scheme'] = 'https';
      if (variant === 'sealed-scheme-mismatch') {
        incoming.headers[':scheme'] = 'http';
        incoming.headers['x-workpass-proxy-key'] = proxySecret;
      }
      const converted = new NodeRequest({ req: incoming });
      assert.equal(new URL(converted.url).protocol, 'https:', variant);
      await assert.rejects(
        resolveTenantRequest(converted),
        status(421),
        variant
      );
    }
  } finally {
    socket.destroy();
  }
});

test('dual-company initial password change resolves the bound employee row instead of the first global row', async () => {
  for (const suffix of ['a', 'b']) {
    const companyId = `company-${suffix}`,
      personId = `dual-person-${suffix}`;
    await db()
      .insert(hrPerson)
      .values({
        id: personId,
        companyId,
        personnelCode: 'MULTI007',
        fullName: `Dual employee ${suffix}`,
        status: suffix === 'a' ? 'inactive' : 'active',
        createdBy: 'dual',
        createdAt: time,
        updatedAt: time,
      });
    await db()
      .insert(hrMembership)
      .values({
        id: `dual-employee-${suffix}`,
        companyId,
        personId,
        userId: 'dual-employee',
        role: 'employee',
        active: true,
        createdAt: time,
        updatedAt: time,
      });
    await db()
      .insert(hrEmployeeLogin)
      .values({
        id: `dual-login-${suffix}`,
        companyId,
        personId,
        userId: 'dual-employee',
        employeeNumber: 'MULTI007',
        managedAccount: true,
        requiresPasswordChange: true,
        createdBy: 'dual',
        createdAt: time,
      });
  }
  const req = request(beta, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password,
  });
  const signed = await scoped(req, () => employeeSignIn(req));
  assert.equal(signed.status, 200);
  const changedRequest = request(
    beta,
    '/api/hr/mobile/change-password',
    {
      currentPassword: password,
      newPassword: 'New-multi-company-password-485!',
    },
    { cookie: cookies(signed) }
  );
  const changed = await scoped(changedRequest, () =>
    employeeChangePassword(changedRequest)
  );
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.companyId, 'company-b');
  const nextLoginRequest = request(beta, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: 'New-multi-company-password-485!',
  });
  const next = await scoped(nextLoginRequest, () =>
    employeeSignIn(nextLoginRequest)
  );
  assert.equal(next.status, 200);
  assert.equal((await next.json()).data.requiresPasswordChange, false);
});

test('central mandatory password change ignores inactive first company and preserves legacy single-eligible callers', async () => {
  await db()
    .update(hrEmployeeLogin)
    .set({ requiresPasswordChange: true })
    .where(eq(hrEmployeeLogin.userId, 'dual-employee'));
  const login = request(central, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: 'New-multi-company-password-485!',
  });
  const signed = await scoped(login, () => employeeSignIn(login));
  assert.equal(signed.status, 200);
  assert.equal((await signed.clone().json()).data.requiresPasswordChange, true);
  await new Promise((resolve) => setTimeout(resolve, 650));
  const change = request(
    central,
    '/api/hr/mobile/change-password',
    {
      currentPassword: 'New-multi-company-password-485!',
      newPassword: 'Central-single-eligible-password-743!',
    },
    { cookie: cookies(signed) }
  );
  const changed = await scoped(change, () => employeeChangePassword(change));
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.companyId, 'company-b');
  const valid = request(central, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: 'Central-single-eligible-password-743!',
  });
  const next = await scoped(valid, () => employeeSignIn(valid));
  assert.equal(next.status, 200);
  assert.equal((await next.json()).data.requiresPasswordChange, false);
});

test('central explicit company selection preserves B with two active relationships and ambiguous legacy input is rejected', async () => {
  const { changeEmployeePassword } =
    await import('../src/modules/hr/core/employee-login');
  await db()
    .update(hrPerson)
    .set({ status: 'active' })
    .where(eq(hrPerson.id, 'dual-person-a'));
  const login = request(central, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: 'Central-single-eligible-password-743!',
  });
  const signed = await scoped(login, () => employeeSignIn(login));
  assert.equal(signed.status, 200);
  const current = await sessionAt(central, cookies(signed));
  assert.ok(current);
  const base = {
    currentPassword: 'Central-single-eligible-password-743!',
    newPassword: 'Central-explicit-company-password-974!',
  };
  await assert.rejects(
    changeEmployeePassword('dual-employee', current.session.id, base),
    status(401)
  );
  await assert.rejects(
    changeEmployeePassword('dual-employee', current.session.id, {
      ...base,
      companyId: 'foreign-company',
    }),
    status(401)
  );
  await assert.rejects(
    changeEmployeePassword('employee-b', current.session.id, {
      ...base,
      companyId: 'company-a',
    }),
    status(401)
  );
  await assert.rejects(
    changeEmployeePassword('dual-employee', current.session.id, {
      ...base,
      companyId: '',
    }),
    { name: 'ZodError' }
  );
  await assert.rejects(
    changeEmployeePassword('dual-employee', current.session.id, {
      ...base,
      companyId: 'x'.repeat(101),
    }),
    { name: 'ZodError' }
  );
  await assert.rejects(
    changeEmployeePassword('dual-employee', current.session.id, {
      ...base,
      unexpected: true,
    }),
    { name: 'ZodError' }
  );
  await new Promise((resolve) => setTimeout(resolve, 650));
  const change = request(
    central,
    '/api/hr/mobile/change-password',
    { ...base, companyId: 'company-b' },
    { cookie: cookies(signed) }
  );
  const changed = await scoped(change, () => employeeChangePassword(change));
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.companyId, 'company-b');
  const old = request(central, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: base.currentPassword,
  });
  assert.equal((await scoped(old, () => employeeSignIn(old))).status, 401);
  const valid = request(central, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: base.newPassword,
  });
  assert.equal((await scoped(valid, () => employeeSignIn(valid))).status, 200);
});

test('custom password company mismatch cannot fall back and matching selector still keeps bound authority', async () => {
  const { changeEmployeePassword } =
    await import('../src/modules/hr/core/employee-login');
  const login = request(beta, '/api/hr/mobile/sign-in', {
    companyId: 'company-b',
    employeeNumber: 'MULTI007',
    password: 'Central-explicit-company-password-974!',
  });
  const signed = await scoped(login, () => employeeSignIn(login));
  assert.equal(signed.status, 200);
  const current = await sessionAt(beta, cookies(signed));
  assert.ok(current);
  const base = {
    currentPassword: 'Central-explicit-company-password-974!',
    newPassword: 'Bound-explicit-company-password-975!',
  };
  await assert.rejects(
    scoped(login, () =>
      changeEmployeePassword('dual-employee', current.session.id, {
        ...base,
        companyId: 'company-a',
      })
    ),
    status(403)
  );
  const result = await scoped(login, () =>
    changeEmployeePassword('dual-employee', current.session.id, {
      ...base,
      companyId: 'company-b',
    })
  );
  assert.equal(result.companyId, 'company-b');
});
