// People / employee-login prerequisites for the employee, leave, claims,
// notification and face specs.
//
// Two halves in one file:
//  - Playwright-side helpers (no app imports): `createPeople` spawns this file
//    as a CLI with the e2e env; `provisionEmployee` / `employeeContext` drive
//    the real HTTP endpoints the employee-access UI and the employee sign-in
//    page use (configure → issue → /api/hr/mobile/sign-in → change-password).
//    The UI path itself is covered by employee-access.spec.ts.
//  - CLI (run as `node --import tsx e2e/support/leave-helpers.ts people`):
//    creates people/sites/assignments server-side with coreCommand, like seed.ts.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type {
  APIRequestContext,
  Browser,
  BrowserContext,
  Page,
} from '@playwright/test';

import { E2E_DIR, E2E_ORIGIN, e2eEnv } from './env';

export type PersonSpec = {
  key: string;
  fullName: string;
  personnelCode?: string;
  /** Assign to a site run by the suite foreman (2026-01-01 → 2099-12-31). */
  site?: boolean;
  status?: 'prospect' | 'active' | 'inactive';
  /** Also record an active employment from this date (YYYY-MM-DD). */
  employmentStartOn?: string;
  /** Passport expiry (YYYY-MM-DD); drives 资料到期 reminders. */
  passportExpiry?: string;
};
export type CreatedPerson = {
  key: string;
  id: string;
  fullName: string;
  personnelCode: string;
  siteId?: string;
};
type SuiteRef = {
  name: string;
  companyId: string;
  actors: { admin: { id: string }; foreman: { id: string } };
};

/** Server-side: create active people (and site assignments) for a suite. */
export function createPeople(
  suite: SuiteRef,
  people: PersonSpec[]
): Record<string, CreatedPerson> {
  mkdirSync(`${E2E_DIR}/suites`, { recursive: true });
  const out = `${E2E_DIR}/suites/${suite.name}-people-${process.pid}-${Date.now()}.json`;
  const input = JSON.stringify({
    companyId: suite.companyId,
    adminId: suite.actors.admin.id,
    foremanId: suite.actors.foreman.id,
    siteName: `E2E site ${suite.name} ${randomUUID().slice(0, 4)}`,
    people,
  });
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'e2e/support/leave-helpers.ts', 'people'],
        {
          env: {
            ...process.env,
            ...e2eEnv,
            E2E_HELPER_IN: input,
            E2E_HELPER_OUT: out,
          },
          stdio: 'pipe',
        }
      );
      return JSON.parse(readFileSync(out, 'utf8'));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/** Unique, valid public company code derived from the company id. */
export function publicCodeFor(companyId: string) {
  return ('E2E-' + companyId.replace(/[^A-Za-z0-9]/g, '').slice(-12))
    .toUpperCase()
    .slice(0, 32);
}

const writeHeaders = {
  origin: E2E_ORIGIN,
  'content-type': 'application/json',
};

/**
 * Retry rate limits (429) and the generic transient failure the shared e2e
 * server returns while SQLite is busy under parallel specs.
 */
async function retry429<
  T extends { status(): number; text(): Promise<string> },
>(send: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    const r = await send();
    const transient =
      r.status() === 429 ||
      r.status() >= 500 ||
      (r.status() === 400 &&
        (await r.text()).includes('Unable to complete this action'));
    if (!transient || i >= 8) return r;
    await new Promise((res) => setTimeout(res, 1500 + i * 1000));
  }
}

async function json(r: {
  ok(): boolean;
  status(): number;
  text(): Promise<string>;
}) {
  const body = await r.text();
  if (!r.ok()) throw new Error(`HTTP ${r.status()}: ${body}`);
  const parsed = JSON.parse(body);
  if (parsed.code !== undefined && parsed.code !== 0)
    throw new Error(`API error: ${body}`);
  return parsed.data;
}

/**
 * Company admin: enable 工号登录 with a public company code (idempotent).
 * `admin` is a request context signed in as the suite admin.
 */
export async function enableEmployeeLogin(
  admin: APIRequestContext,
  companyId: string,
  publicCode: string
) {
  const settings = await json(
    await retry429(() =>
      admin.get(`/api/hr/employee-access?companyId=${companyId}`)
    )
  );
  const current = settings.settings;
  if (current?.enabled && current?.publicCode) return current.publicCode;
  await json(
    await retry429(() =>
      admin.post('/api/hr/employee-access', {
        headers: writeHeaders,
        data: {
          companyId,
          action: 'configure',
          data: {
            publicCode,
            enabled: true,
            version: current?.version ?? 0,
          },
        },
      })
    )
  );
  return publicCode;
}

/** HR: issue an employee login for a person; returns 工号 + initial password. */
export async function issueEmployeeLogin(
  hr: APIRequestContext,
  companyId: string,
  person: { id: string; fullName: string }
): Promise<{ employeeNumber: string; initialPassword: string }> {
  const found = await json(
    await retry429(() =>
      hr.get(
        `/api/hr/employee-access?${new URLSearchParams({ companyId, peopleSearch: person.fullName })}`
      )
    )
  );
  const row = found.items.find((p: { id: string }) => p.id === person.id);
  if (!row) throw new Error('Person not found among active people');
  const personId = person.id;
  const issued = await json(
    await retry429(() =>
      hr.post('/api/hr/employee-access', {
        headers: writeHeaders,
        data: {
          companyId,
          action: 'issue',
          data: { personId, version: row.version },
        },
      })
    )
  );
  if (!issued.initialPassword)
    throw new Error(
      'Issue returned no initial password: ' + JSON.stringify(issued)
    );
  return {
    employeeNumber: issued.employeeNumber,
    initialPassword: issued.initialPassword,
  };
}

/** Employee: sign in with 工号 + password through the public mobile endpoint. */
export async function employeeSignInApi(
  request: APIRequestContext,
  companyId: string,
  employeeNumber: string,
  password: string
) {
  return json(
    await retry429(() =>
      request.post('/api/hr/mobile/sign-in', {
        headers: writeHeaders,
        data: { companyId, employeeNumber, password },
      })
    )
  ) as Promise<{ companyId: string; requiresPasswordChange: boolean }>;
}

export async function employeeChangePasswordApi(
  request: APIRequestContext,
  companyId: string,
  currentPassword: string,
  newPassword: string
) {
  return json(
    await retry429(() =>
      request.post('/api/hr/mobile/change-password', {
        headers: writeHeaders,
        data: { companyId, currentPassword, newPassword },
      })
    )
  );
}

export type EmployeeLogin = {
  personId: string;
  fullName: string;
  employeeNumber: string;
  password: string;
  /** Cookies of a signed-in, password-changed employee session. */
  storageState: Awaited<ReturnType<BrowserContext['storageState']>>;
};

/**
 * Full prerequisite for employee-facing specs: enable employee login (admin),
 * issue a login (hr), sign the employee in and change the initial password.
 * Returns a reusable storageState for `browser.newContext({ storageState })`.
 */
export async function provisionEmployee(
  browser: Browser,
  suite: SuiteRef & {
    runId: string;
    actors: Record<
      'admin' | 'hr',
      { cookies: { name: string; value: string; url: string }[] }
    >;
  },
  person: { id: string; fullName: string }
): Promise<EmployeeLogin> {
  const ctxFor = async (
    cookies?: { name: string; value: string; url: string }[]
  ) => {
    const c = await browser.newContext({
      baseURL: E2E_ORIGIN,
      locale: 'zh-CN',
      timezoneId: 'Asia/Singapore',
    });
    if (cookies) await c.addCookies(cookies);
    return c;
  };
  const admin = await ctxFor(suite.actors.admin.cookies);
  const hr = await ctxFor(suite.actors.hr.cookies);
  const emp = await ctxFor();
  try {
    await enableEmployeeLogin(
      admin.request,
      suite.companyId,
      publicCodeFor(suite.companyId)
    );
    const issued = await issueEmployeeLogin(
      hr.request,
      suite.companyId,
      person
    );
    const password = `E2e-Employee-${suite.runId}-Pw`;
    const signed = await employeeSignInApi(
      emp.request,
      suite.companyId,
      issued.employeeNumber,
      issued.initialPassword
    );
    if (signed.requiresPasswordChange)
      await employeeChangePasswordApi(
        emp.request,
        suite.companyId,
        issued.initialPassword,
        password
      );
    return {
      personId: person.id,
      fullName: person.fullName,
      employeeNumber: issued.employeeNumber,
      password,
      storageState: await emp.storageState(),
    };
  } finally {
    await admin.close();
    await hr.close();
    await emp.close();
  }
}

/**
 * Navigate and wait for `ready`; reload up to twice when the shared e2e
 * server answers a transient failure (SQLite busy while other specs run
 * shows "工作空间读取失败" / the signed-out landing).
 */
export async function gotoReady(
  page: Page,
  url: string,
  ready: ReturnType<Page['locator']>,
  timeout = 20_000
) {
  await page.goto(url);
  for (let attempt = 0; ; attempt++) {
    try {
      await ready.first().waitFor({ state: 'visible', timeout });
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.reload();
    }
  }
}

/** A new zh-CN / Asia/Singapore context signed in from a storageState. */
export async function employeeContext(
  browser: Browser,
  storageState?: EmployeeLogin['storageState']
) {
  return browser.newContext({
    baseURL: E2E_ORIGIN,
    locale: 'zh-CN',
    timezoneId: 'Asia/Singapore',
    storageState,
  });
}

/**
 * UI: the employee entry on /zh/sign-in — search the company by its public
 * code, pick it, enter 工号 + password and submit. Leaves the page either on
 * the forced initial-password step or on the employee workspace.
 */
export async function signInEmployeeUi(
  page: Page,
  login: { publicCode: string; employeeNumber: string; password: string }
) {
  await page.goto('/zh/sign-in');
  const picked = page.getByRole('button', {
    name: new RegExp(login.publicCode, 'i'),
  });
  if (!(await picked.isVisible().catch(() => false))) {
    const search = page.getByLabel('查找公司');
    if (!(await search.isVisible().catch(() => false)))
      await page.getByRole('button', { name: '添加其他公司' }).click();
    await page.getByLabel('查找公司').fill(login.publicCode);
    await picked.click();
  }
  await page.getByLabel('员工工号').fill(login.employeeNumber);
  await page
    .getByRole('textbox', { name: '密码', exact: true })
    .first()
    .fill(login.password);
  for (let i = 0; i < 6; i++) {
    await page
      .getByRole('button', { name: '登录', exact: true })
      .first()
      .click();
    const outcome = await Promise.race([
      page
        .getByText(/过于频繁/)
        .first()
        .waitFor({ timeout: 4000 })
        .then(() => 'limited'),
      page
        .waitForURL(/employeePassword=1|\/hr\?/, { timeout: 4000 })
        .then(() => 'ok'),
    ]).catch(() => 'pending');
    if (outcome !== 'limited') return;
    await page.waitForTimeout(1500);
  }
}

/** UI: the forced initial-password step after the first employee sign-in. */
export async function changeInitialPasswordUi(
  page: Page,
  currentPassword: string,
  newPassword: string
) {
  await page.getByLabel('当前密码').fill(currentPassword);
  await page
    .getByRole('textbox', { name: '新密码', exact: true })
    .fill(newPassword);
  await page
    .getByRole('textbox', { name: '确认密码', exact: true })
    .fill(newPassword);
  await page.getByRole('button', { name: '修改密码并继续' }).click();
  await page.waitForURL(/\/zh\/hr\?companyId=/);
}

// ---------------------------------------------------------------- CLI half
const isCli = /leave-helpers\.ts$/.test(process.argv[1] ?? '');
if (isCli) {
  const [command] = process.argv.slice(2);
  const input = JSON.parse(process.env.E2E_HELPER_IN || '{}');
  const { envConfigs } = await import('../../src/config');
  if (!envConfigs.database_url.startsWith('file:work/e2e/'))
    throw new Error('Refusing to touch anything except the e2e database');
  const { coreCommand, getContext } = await import('../../src/modules/hr/core');
  const { db } = await import('../../src/core/db');
  const { hrPerson, hrSite, hrAssignment, hrEmployment } =
    await import('../../src/config/db/schema');
  const { and, eq } = await import('drizzle-orm');
  const admin = await getContext(input.adminId, input.companyId);
  if (command === 'people') {
    // Idempotent so a retry after SQLite "busy" never duplicates people.
    const result: Record<string, CreatedPerson> = {};
    let [site] = await db()
      .select()
      .from(hrSite)
      .where(
        and(
          eq(hrSite.companyId, input.companyId),
          eq(hrSite.name, input.siteName)
        )
      );
    let siteId: string | undefined = site?.id;
    for (const spec of input.people as PersonSpec[]) {
      const [existing] = await db()
        .select()
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.companyId, input.companyId),
            eq(hrPerson.fullName, spec.fullName)
          )
        );
      const person =
        existing ??
        (await coreCommand(admin, 'person.save', {
          fullName: spec.fullName,
          personnelCode: spec.personnelCode ?? '',
          status: spec.status ?? 'active',
          ...(spec.passportExpiry
            ? { passportExpiry: spec.passportExpiry }
            : {}),
        }));
      if (spec.site) {
        if (!siteId) {
          site = await coreCommand(admin, 'site.save', {
            name: input.siteName,
            foremanUserId: input.foremanId,
          });
          siteId = site.id;
        }
        const [assigned] = await db()
          .select({ id: hrAssignment.id })
          .from(hrAssignment)
          .where(
            and(
              eq(hrAssignment.personId, person.id),
              eq(hrAssignment.siteId, siteId!)
            )
          );
        if (!assigned)
          await coreCommand(admin, 'assignment.save', {
            personId: person.id,
            siteId,
            foremanUserId: input.foremanId,
            startOn: '2026-01-01',
            endOn: '2099-12-31',
          });
      }
      if (spec.employmentStartOn) {
        const [employed] = await db()
          .select({ id: hrEmployment.id })
          .from(hrEmployment)
          .where(eq(hrEmployment.personId, person.id));
        if (!employed)
          await coreCommand(admin, 'employment.save', {
            personId: person.id,
            employerName: 'E2E Employer Pte Ltd',
            startOn: spec.employmentStartOn,
            status: 'active',
          });
      }
      result[spec.key] = {
        key: spec.key,
        id: person.id,
        fullName: spec.fullName,
        personnelCode: person.personnelCode,
        siteId: spec.site ? siteId : undefined,
      };
    }
    writeFileSync(process.env.E2E_HELPER_OUT!, JSON.stringify(result), {
      mode: 0o600,
    });
  } else throw new Error('Unknown command ' + command);
  process.exit(0);
}
