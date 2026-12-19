// Server-side prerequisites for the time / team / attendance / roster specs.
//
// Specs call `seedOps(suite, ops)` which runs this file in a child process
// (`node --import tsx`) with the isolated e2e env, the same way fixtures.ts
// seeds suites. Only use it for prerequisites; the flow under test must go
// through the UI.
//
// An op calls one server command as a company role:
//   { ref: 'p1', as: 'admin', call: 'core', action: 'person.save', data: {...} }
// `call` is 'core' (coreCommand), 'ops' (operationsCommand) or
// '<module path under src/modules/hr>#<exportName>' for any
// `(ctx, action, data)` command function, e.g. 'attendance#attendanceCommand'.
// With `args` the function is called as fn(ctx, ...args) instead.
// `call: 'insert'` inserts `data` (object or array) into the table exported
// as `action` = '<file under src/config/db>#<tableExport>' (for injecting
// rows no command creates, e.g. raw device clock events).
// Strings like '{{p1.id}}' (or '{{actors.foreman.id}}') are replaced with
// earlier results before the call. Returns { [ref]: result }.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';

import { E2E_DIR, e2eEnv } from './env';
import type { CompanyRole, Suite } from './fixtures';

export type SeedOp = {
  ref?: string;
  as?: CompanyRole;
  call?: string;
  action?: string;
  data?: unknown;
  args?: unknown[];
};

export function seedOps(suite: Suite, ops: SeedOp[]): Record<string, any> {
  mkdirSync(`${E2E_DIR}/suites`, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const input = `${E2E_DIR}/suites/ops-${stamp}.in.json`;
  const out = `${E2E_DIR}/suites/ops-${stamp}.out.json`;
  writeFileSync(
    input,
    JSON.stringify({
      companyId: suite.companyId,
      actors: suite.actors,
      ops,
    }),
    { mode: 0o600 }
  );
  let lastError: any;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'e2e/support/time-helpers.ts', input, out],
        { env: { ...process.env, ...e2eEnv }, stdio: 'pipe' }
      );
      return JSON.parse(readFileSync(out, 'utf8'));
    } catch (e: any) {
      lastError = e;
      // Only SQLite lock contention is worth retrying; anything else is a
      // real fixture error that would fail the same way again. Ops are not
      // one transaction: the child records each finished op in
      // `<out>.partial` and a retry resumes after the last one.
      if (!/SQLITE_BUSY|database is locked/.test(String(e.stderr ?? e))) break;
    }
  }
  throw new Error(
    `seedOps failed: ${String(lastError?.stderr ?? lastError).slice(0, 4000)}`
  );
}

/** Active people assigned to a new site run by the suite foreman. */
export function seedPeopleOnSite(
  suite: Suite,
  opts: {
    prefix: string;
    count: number;
    siteName: string;
    startOn?: string;
    endOn?: string | null;
    employment?: boolean;
  }
) {
  const ops: SeedOp[] = [
    {
      ref: 'site',
      action: 'site.save',
      data: { name: opts.siteName, foremanUserId: suite.actors.foreman.id },
    },
  ];
  for (let i = 1; i <= opts.count; i++) {
    ops.push({
      ref: `p${i}`,
      action: 'person.save',
      data: {
        fullName: `${opts.prefix} ${String(i).padStart(2, '0')}`,
        status: 'active',
        personnelCode: `${opts.prefix.replace(/\W+/g, '-')}-${i}`,
      },
    });
    ops.push({
      ref: `a${i}`,
      action: 'assignment.save',
      data: {
        personId: `{{p${i}.id}}`,
        siteId: '{{site.id}}',
        foremanUserId: suite.actors.foreman.id,
        startOn: opts.startOn ?? '2026-01-01',
        endOn: opts.endOn === undefined ? '2099-12-31' : opts.endOn,
      },
    });
    if (opts.employment)
      ops.push({
        ref: `e${i}`,
        action: 'employment.save',
        data: {
          personId: `{{p${i}.id}}`,
          employerName: suite.companyName,
          startOn: opts.startOn ?? '2026-01-01',
          status: 'active',
        },
      });
  }
  const r = seedOps(suite, ops);
  return {
    site: r.site,
    people: Array.from({ length: opts.count }, (_, i) => r[`p${i + 1}`]),
    raw: r,
  };
}

// ---------------------------------------------------------------------------
// Page helpers. The e2e server shares one SQLite file with every spec running
// in parallel, so a read can transiently fail (工作空间读取失败, a signed-out
// shell with a 登录 link) or a write can answer the generic retryable error
// 暂时无法完成此操作. A user would reload / press save again; so do these.
export const TRANSIENT =
  /暂时无法完成此操作|工作空间读取失败|操作未完成，请刷新后重试/;

async function expectLib() {
  return (await import('@playwright/test')).expect;
}

/** goto `url` and wait for `ready`, reloading after transient read failures. */
export async function openPage(page: Page, url: string, ready: Locator) {
  const expect = await expectLib();
  await page.goto(url);
  await expect(async () => {
    const signedOut = page
      .getByRole('link', { name: '登录', exact: true })
      .first();
    const failed = page.getByText(TRANSIENT).first();
    if ((await signedOut.isVisible()) || (await failed.isVisible()))
      await page.reload();
    await expect(ready.first()).toBeVisible({ timeout: 8000 });
  }).toPass({ timeout: 90_000 });
}

/**
 * Click `button` and wait for `done`; when a transient error toast/alert
 * appears and the button is still there, click it again (same request).
 */
export async function clickUntil(page: Page, button: Locator, done: Locator) {
  const expect = await expectLib();
  await button.click();
  await expect(async () => {
    const failed = page
      .locator('[data-sonner-toast][data-type="error"], [role="alert"]')
      .filter({ hasText: TRANSIENT })
      .first();
    if ((await failed.isVisible()) && (await button.isVisible())) {
      await page.waitForTimeout(500);
      if (await button.isEnabled()) await button.click();
    }
    await expect(done.first()).toBeVisible({ timeout: 6000 });
  }).toPass({ timeout: 60_000 });
}

/**
 * Press the dialog's submit button until the dialog closes, retrying the same
 * request after a transient error. Fails fast on any other error toast.
 */
export async function saveDialog(
  page: Page,
  dialog: Locator = page.getByRole('dialog'),
  name: string | RegExp = '保存记录'
) {
  const expect = await expectLib();
  const button = dialog.getByRole('button', { name, exact: true });
  await button.click();
  await expect(async () => {
    const errors = page.locator('[data-sonner-toast][data-type="error"]');
    if (await dialog.isVisible()) {
      const text = (await errors.allInnerTexts()).join(' ');
      if (TRANSIENT.test(text) && (await button.isEnabled())) {
        await errors
          .first()
          .click({ trial: true })
          .catch(() => {});
        await button.click();
      } else if (text) throw new Error(`Save failed: ${text}`);
    }
    await expect(dialog).toBeHidden({ timeout: 6000 });
  }).toPass({ timeout: 60_000 });
}

// ---------------------------------------------------------------------------
// Child-process entry: only runs when executed directly, never on import.
if (process.argv[1]?.endsWith('time-helpers.ts') && process.argv[3]) {
  const [input, out] = process.argv.slice(2);
  const { envConfigs } = await import('../../src/config');
  if (!envConfigs.database_url.startsWith('file:work/e2e/'))
    throw new Error('Refusing to seed anything except the e2e database');
  const { coreCommand, getContext } = await import('../../src/modules/hr/core');
  const { operationsCommand } = await import('../../src/modules/hr/operations');
  const spec = JSON.parse(readFileSync(input!, 'utf8'));
  const { existsSync } = await import('node:fs');
  const partial = `${out}.partial`;
  const saved = existsSync(partial)
    ? JSON.parse(readFileSync(partial, 'utf8'))
    : { done: 0, results: {} };
  const results: Record<string, any> = {
    ...saved.results,
    actors: spec.actors,
  };
  const checkpoint = (done: number) => {
    const { actors, ...rest } = results;
    writeFileSync(partial, JSON.stringify({ done, results: rest }), {
      mode: 0o600,
    });
  };
  const resolve = (v: any): any => {
    if (typeof v === 'string') {
      const whole = v.match(/^\{\{([\w.]+)\}\}$/);
      const get = (path: string) =>
        path.split('.').reduce((o: any, k) => o?.[k], results);
      if (whole) return get(whole[1]!);
      return v.replace(/\{\{([\w.]+)\}\}/g, (_, p) => String(get(p)));
    }
    if (Array.isArray(v)) return v.map(resolve);
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, resolve(x)])
      );
    return v;
  };
  const contexts = new Map<string, any>();
  const ops = spec.ops as SeedOp[];
  for (let index = saved.done; index < ops.length; index++) {
    const op = ops[index]!;
    const role = op.as ?? 'admin';
    if (!contexts.has(role))
      contexts.set(
        role,
        await getContext(spec.actors[role].id, spec.companyId)
      );
    const ctx = contexts.get(role);
    const call = op.call ?? 'core';
    let fn: any;
    if (call === 'insert') {
      const { db } = await import('../../src/core/db');
      const [file, table] = (op.action ?? '').split('#');
      const t = (await import(`../../src/config/db/${file}`))[table!];
      const rows = resolve(op.data);
      const inserted = await db().insert(t).values(rows).returning();
      if (op.ref)
        results[op.ref] = Array.isArray(rows) ? inserted : inserted[0];
      checkpoint(index + 1);
      continue;
    }
    if (call === 'core') fn = coreCommand;
    else if (call === 'ops') fn = operationsCommand;
    else {
      const [mod, name] = call.split('#');
      fn = (await import(`../../src/modules/hr/${mod}`))[name!];
      if (typeof fn !== 'function') throw new Error(`No export ${call}`);
    }
    const result = op.args
      ? await fn(ctx, ...resolve(op.args))
      : await fn(ctx, op.action, resolve(op.data ?? {}));
    if (op.ref) results[op.ref] = result;
    checkpoint(index + 1);
  }
  delete results.actors;
  writeFileSync(out!, JSON.stringify(results, null, 2), { mode: 0o600 });
  process.exit(0);
}
