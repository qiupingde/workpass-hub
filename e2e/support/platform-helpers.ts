// Helpers for the platform (SaaS template) specs: auth, settings, admin and
// HTTP-level API checks. Company actors come from fixtures.ts; the platform
// super admin is the email/password account created by rbac:init.
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Locator,
  Page,
} from '@playwright/test';

import { E2E_ORIGIN, PLATFORM_ADMIN } from './env';
import type { Actor } from './fixtures';

/** The app shell nests <main> (SidebarInset > page); this is the page one. */
export function appMain(page: Page) {
  return page.getByRole('main').last();
}

/** Fresh anonymous browser context, zh-CN / Asia/Singapore like `as()`. */
export async function anonContext(browser: Browser) {
  return browser.newContext({
    baseURL: E2E_ORIGIN,
    locale: 'zh-CN',
    timezoneId: 'Asia/Singapore',
  });
}

/**
 * Signs the context in as the platform super admin through the better-auth
 * email endpoint (the UI form is covered by auth.spec.ts). Cookies land in
 * the context, so pages opened from it are signed in.
 */
export async function signInPlatformAdmin(ctx: BrowserContext) {
  const res = await postSignIn(
    ctx.request,
    PLATFORM_ADMIN.email,
    PLATFORM_ADMIN.password
  );
  if (!res.ok())
    throw new Error(
      `platform admin sign-in failed: ${res.status()} ${await res.text()}`
    );
}

/**
 * better-auth limits /sign-in and /sign-up to 3 calls per 10 s per IP, and
 * every e2e worker shares 127.0.0.1, so wait out a 429 instead of failing.
 */
export async function retryRateLimited(
  call: () => Promise<APIResponse>,
  attempts = 8
) {
  let res = await call();
  for (let i = 1; i < attempts && res.status() === 429; i++) {
    await new Promise((r) => setTimeout(r, 11_000));
    res = await call();
  }
  return res;
}

export function postSignIn(
  request: APIRequestContext,
  email: string,
  password: string
) {
  return retryRateLimited(() =>
    request.post('/api/auth/sign-in/email', {
      headers: { Origin: E2E_ORIGIN },
      data: { email, password },
    })
  );
}

/**
 * Clicks a submit button that posts to a rate-limited better-auth endpoint
 * (`/sign-in/email`, `/sign-up/email`), retrying after a 429.
 */
export async function submitAuthForm(
  page: Page,
  submit: Locator,
  endpoint: string,
  attempts = 8
) {
  for (let i = 0; ; i++) {
    const response = page.waitForResponse((r) => r.url().includes(endpoint));
    await submit.click();
    const res = await response;
    if (res.status() !== 429 || i + 1 >= attempts) return res;
    await page.waitForTimeout(11_000);
  }
}

/**
 * page.goto for signed-in pages. The app shell treats *any* failed
 * /api/auth/get-session as "signed out" and bounces to /sign-in. Under
 * parallel e2e load that happens spuriously: better-auth rate-limits
 * get-session per IP (100 per 10 s, all runs share 127.0.0.1 -> 429), and
 * SQLite contention can surface as a 500. Only that case (a 429/5xx session
 * check *and* a landing on sign-in) is retried, so a real logout still fails.
 */
export async function gotoApp(page: Page, path: string, attempts = 4) {
  for (let i = 0; ; i++) {
    let limited = false;
    const onResponse = (r: { url(): string; status(): number }) => {
      if (r.url().includes('/api/auth/get-session') && r.status() >= 429)
        limited = true;
    };
    page.on('response', onResponse);
    const res = await page.goto(path);
    await page
      .waitForLoadState('networkidle', { timeout: 10_000 })
      .catch(() => {});
    page.off('response', onResponse);
    if (!limited || !page.url().includes('/sign-in') || i + 1 >= attempts)
      return res;
    await page.waitForTimeout(11_000);
  }
}

/** Records whether any session check failed with 429/5xx (see gotoApp). */
export function watchSessionChecks(page: Page) {
  let failed = false;
  page.on('response', (r) => {
    if (r.url().includes('/api/auth/get-session') && r.status() >= 429)
      failed = true;
  });
  return { failed: () => failed };
}

/**
 * Waits for a post-sign-in redirect to reach `path` (pathname only), then,
 * if the shell bounced back to /sign-in *because a session check failed*
 * (see gotoApp), loads `path` again. A redirect that never reaches `path`,
 * or a bounce with healthy session checks, still fails the caller.
 */
export async function landSignedIn(
  page: Page,
  path: string,
  watch: { failed(): boolean }
) {
  await page.waitForURL((u) => u.pathname === path);
  await page
    .waitForLoadState('networkidle', { timeout: 10_000 })
    .catch(() => {});
  if (page.url().includes('/sign-in') && watch.failed())
    await gotoApp(page, path);
}

/** Cookie header value for a seeded actor (for raw `request` calls). */
export function cookieHeader(actor: Actor) {
  return actor.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

/** Headers a same-origin browser fetch would send, optionally signed in. */
export function apiHeaders(actor?: Actor) {
  return {
    Origin: E2E_ORIGIN,
    ...(actor ? { cookie: cookieHeader(actor) } : {}),
  };
}

/** POST /api/hr/command as `actor` (or anonymously). */
export function hrCommand(
  request: APIRequestContext,
  actor: Actor | undefined,
  body: { companyId?: string; action: string; data: Record<string, unknown> }
) {
  return request.post('/api/hr/command', {
    headers: apiHeaders(actor),
    data: body,
  });
}
