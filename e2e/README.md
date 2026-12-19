# WorkPass Hub Web E2E

Playwright end-to-end suite for the web app (HR workspace, employee/foreman
web entry, platform admin, user settings, auth, public pages, HTTP API
boundaries). Android is covered separately by the Gradle JVM and instrumented
tests in `mobile/android`; face recognition and real-device GPS have manual
cases in `docs/HR-MANUAL-TEST-CASES.md`.

## Run

```sh
pnpm test:e2e:build   # production build with the isolated e2e env (~30 s)
pnpm test:e2e         # starts the server on :3199 if needed, runs all specs
pnpm test:e2e:report  # open the HTML report
pnpm test:e2e:reset   # wipe work/e2e (DB, results) for a clean slate
```

Single file: `pnpm test:e2e e2e/specs/people.spec.ts`. Rebuild after changing
app source; spec changes need no rebuild.

## Isolation

- Database `work/e2e/e2e.db`, port 3199, `AUTH_SECRET` and env from
  `e2e/support/env.ts`. Never touches `data/local.db` or a `pnpm dev` on 3108.
- Notification sending is disabled; no face service, AI agent or external
  payment/bank endpoint is configured.
- Global setup pushes the schema and runs `rbac:init` with the test-only
  platform admin (`PLATFORM_ADMIN` in `env.ts`).
- Every spec file gets its own freshly seeded company named
  `E2E <file> <runId>` with signed-in accounts for `admin`, `hr`,
  `caseworker`, `finance`, `foreman`, plus a company-less `loner`. Data from
  earlier runs stays but never collides.

## Writing specs

```ts
import { expect, hrPath, test } from '../support/fixtures';

test.describe.configure({ mode: 'serial' }); // when tests build on each other

test('hr approves a timesheet', async ({ as, suite }) => {
  const page = await as('hr'); // signed in, zh-CN, Asia/Singapore
  await page.goto(hrPath(suite, '/hr', { tab: 'time' }));
});
```

- Prefer role/label locators with the Chinese UI text; scope to `main`,
  `dialog` or `banner` (the layout renders hidden mobile copies).
- Use unique names (`suite.runId`) for created records.
- Seed through the UI whenever that UI is what the spec covers; use helpers
  in `e2e/support/` (server modules via tsx, like `seed.ts`) only for
  prerequisites another spec already covers through the UI.
- A spec that finds a product bug keeps asserting the correct behaviour and
  is marked `test.fail()` with a `// BUG:` comment describing it.

## Reliability notes

- Default is one worker. With 2+ workers the server and the seed child
  processes write the same SQLite file at once and some tests fail with
  `SQLITE_BUSY: database is locked`; rerun serially before treating such a
  failure as a product bug.
- Start from a fresh database (`pnpm test:e2e:reset`) for a clean full run:
  some finance helpers use fixed personnel codes that collide with an earlier
  run's data.
- `CONFIG_ENCRYPTION_KEY` is not set, so bank-profile saving, the bank export
  file and claim receipt upload are skipped or asserted as refused.
- Final verified run (2026-11-23, one worker): 260 passed, 1 skipped.
