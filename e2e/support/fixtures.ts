// Shared fixtures for every e2e spec.
//
// Each spec file gets its own freshly seeded company (named after the file),
// with one signed-in account per company role, plus a company-less "loner".
// `as(role)` returns a page already signed in as that role, locale zh-CN.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { E2E_DIR, E2E_ORIGIN, e2eEnv } from './env';

export type CompanyRole = 'admin' | 'hr' | 'caseworker' | 'finance' | 'foreman';
export type Actor = {
  role: string;
  id: string;
  email: string;
  name: string;
  cookies: { name: string; value: string; url: string }[];
};
export type Suite = {
  name: string;
  runId: string;
  companyId: string;
  companyName: string;
  actors: Record<CompanyRole, Actor>;
  loner: Actor;
};

const seeded = new Map<string, Suite>();

/** Seed a brand-new company for `name` (retried: SQLite may be busy). */
export function seedSuite(name: string): Suite {
  const out = `${E2E_DIR}/suites/${name}-${process.pid}-${Date.now()}.json`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'e2e/support/seed.ts', name],
        {
          env: { ...process.env, ...e2eEnv, E2E_SEED_OUT: out },
          stdio: 'pipe',
        }
      );
      const st = JSON.parse(readFileSync(out, 'utf8'));
      return { name, runId: st.runId, loner: st.loner, ...st.suites[name] };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

export function suiteNameFor(file: string) {
  return basename(file).replace(/\.spec\.ts$/, '');
}

/** HR path with the company selected, e.g. hr(suite, '/hr', {tab:'people'}). */
export function hrPath(
  suite: Pick<Suite, 'companyId'>,
  path = '/hr',
  query: Record<string, string> = {}
) {
  const q = new URLSearchParams({ companyId: suite.companyId, ...query });
  return `/zh${path}?${q}`;
}

type Fixtures = {
  suite: Suite;
  as: (who: CompanyRole | 'loner' | Actor) => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  suite: async ({}, use, testInfo) => {
    const name = suiteNameFor(testInfo.file);
    if (!seeded.has(name)) seeded.set(name, seedSuite(name));
    await use(seeded.get(name)!);
  },
  as: async ({ browser, suite }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (who) => {
      const actor =
        typeof who === 'object'
          ? who
          : who === 'loner'
            ? suite.loner
            : suite.actors[who];
      const ctx = await browser.newContext({
        baseURL: E2E_ORIGIN,
        locale: 'zh-CN',
        timezoneId: 'Asia/Singapore',
      });
      await ctx.addCookies(actor.cookies);
      contexts.push(ctx);
      return ctx.newPage();
    });
    for (const c of contexts) await c.close();
  },
});

export { expect };

/** Fails the test on uncaught page errors (React crashes, etc.). */
export function trackPageErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
