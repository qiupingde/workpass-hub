import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';

// Only run against the deliberately copied synthetic SQLite fixture.
const dir = resolve(
  'work/business-journey-20261029/onboarding-restart-qa-20261110'
);
const fixture = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
assert.equal(fixture.synthetic, true);
assert.equal(fixture.origin, 'http://127.0.0.1:3593');
assert.ok(
  fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/onboarding-restart-qa-20261110/synthetic.db'
  )
);
const require = createRequire(
  resolve(process.env.WORKPASS_PLAYWRIGHT_DIR, 'package.json')
);
const { chromium } = require('playwright');
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
let server;
async function startServer() {
  server = spawn(process.execPath, [resolve('.output/server/index.mjs')], {
    cwd: dir,
    env: {
      ...process.env,
      ...fixture.environment,
      HOST: '127.0.0.1',
      PORT: '3593',
    },
    stdio: 'ignore',
    windowsHide: true,
  });
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null)
      throw Error('Synthetic server exited unexpectedly');
    try {
      await fetch(fixture.origin);
      return;
    } catch {
      await delay(500);
    }
  }
  throw Error('Synthetic server did not start');
}
async function stopServer() {
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  server = undefined;
}
async function openDraft(browser, actor = 'journey-admin') {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const login = await context.request.post(
    fixture.origin + '/api/auth/sign-in/email',
    {
      data: {
        email: fixture.actors.find((x) => x.id === actor).email,
        password: fixture.password,
      },
      headers: { origin: fixture.origin },
    }
  );
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(
    `${fixture.origin}/zh/hr?companyId=${encodeURIComponent(fixture.companyId)}`,
    { waitUntil: 'domcontentloaded' }
  );
  await page
    .getByTestId('hr-sidebar-nav')
    .getByRole('button', { name: '人员档案', exact: true })
    .click();
  await page.getByRole('button', { name: '建档草稿', exact: true }).click();
  await page
    .getByRole('button', { name: 'Synthetic Resume Example', exact: false })
    .click();
  await page.getByRole('navigation', { name: '建档步骤' }).waitFor();
  await page.waitForTimeout(500);
  const stepButton = page.getByRole('button', { name: /人员信息/ });
  if ((await stepButton.getAttribute('aria-current')) !== 'step') {
    const [stepSave] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/command') &&
          r.request().postData()?.includes('onboarding.save')
      ),
      stepButton.click(),
    ]);
    assert.equal(stepSave.status(), 200);
  }
  await page.getByLabel('原籍地区／省邦').waitFor();
  return { context, page };
}
let browser;
try {
  await startServer();
  browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  const admin = await openDraft(browser);
  const versionDb = createClient({ url: fixture.environment.DATABASE_URL });
  const versionBefore = Number(
    (
      await versionDb.execute({
        sql: 'select version from hr_onboarding_draft where company_id=?',
        args: [fixture.companyId],
      })
    ).rows[0].version
  );
  await admin.page.getByLabel('原籍地区／省邦').fill('Admin unsaved edit');
  await admin.page.getByRole('button', { name: /人员信息/ }).click();
  await admin.page.waitForTimeout(700);
  const versionAfter = Number(
    (
      await versionDb.execute({
        sql: 'select version from hr_onboarding_draft where company_id=?',
        args: [fixture.companyId],
      })
    ).rows[0].version
  );
  versionDb.close();
  assert.equal(
    await admin.page.getByLabel('原籍地区／省邦').inputValue(),
    'Admin unsaved edit'
  );
  assert.equal(
    versionAfter,
    versionBefore,
    'Clicking the current step must not save a draft or change its version'
  );

  const hr = await openDraft(browser, 'journey-hr');
  await hr.page.getByLabel('原籍地区／省邦').fill('HR winning edit');
  const [success] = await Promise.all([
    hr.page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.save')
    ),
    hr.page.getByRole('button', { name: '保存草稿', exact: true }).click(),
  ]);
  assert.equal(success.status(), 200);
  assert.equal((await success.json()).code, 0);
  const [navigationSave] = await Promise.all([
    hr.page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.save')
    ),
    hr.page.getByRole('button', { name: /资料来源/ }).click(),
  ]);
  assert.equal(navigationSave.status(), 200);
  assert.equal((await navigationSave.json()).code, 0);
  await admin.page.getByLabel('原籍地区／省邦').fill('Admin unsaved edit');
  const [failure] = await Promise.all([
    admin.page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.save')
    ),
    admin.page.getByRole('button', { name: '保存草稿', exact: true }).click(),
  ]);
  assert.equal(failure.status(), 409);
  const alert = admin.page.getByRole('alert');
  await alert.waitFor();
  assert.ok((await alert.innerText()).includes('草稿已更新'));
  assert.equal(
    await admin.page.getByLabel('原籍地区／省邦').inputValue(),
    'Admin unsaved edit'
  );
  const db = createClient({ url: fixture.environment.DATABASE_URL });
  try {
    const row = (
      await db.execute({
        sql: 'select data_json,status from hr_onboarding_draft where company_id=?',
        args: [fixture.companyId],
      })
    ).rows[0];
    assert.equal(
      JSON.parse(row.data_json).person.homeRegion,
      'HR winning edit'
    );
    assert.equal(row.status, 'draft');
  } finally {
    db.close();
  }
  let reloadDialog;
  admin.page.once('dialog', async (dialog) => {
    reloadDialog = dialog.type();
    await dialog.dismiss();
  });
  await admin.page
    .reload({ waitUntil: 'domcontentloaded', timeout: 5000 })
    .catch(() => {});
  assert.equal(reloadDialog, 'beforeunload');
  assert.equal(
    await admin.page.getByLabel('原籍地区／省邦').inputValue(),
    'Admin unsaved edit'
  );
  await admin.page.screenshot({
    path: resolve(dir, 'onboarding-concurrent.png'),
    fullPage: false,
  });
  await admin.context.close();
  await hr.context.close();
  console.log(
    JSON.stringify({
      synthetic: true,
      winningSavePreserved: true,
      staleSaveRejected: true,
      unsavedValueRetained: true,
      conflictVisible: true,
      otherStepStillSaves: true,
      conflictReloadCanceled: true,
    })
  );
} finally {
  if (browser) await browser.close();
  await stopServer();
}
