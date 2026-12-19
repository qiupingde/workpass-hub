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
  const { context, page } = await openDraft(browser);
  const newValue = `Unsaved navigation ${Date.now()}`;
  await page.getByLabel('原籍地区／省邦').fill(newValue);
  const beforeUnloadPrevented = await page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  assert.equal(
    beforeUnloadPrevented,
    true,
    'Unloading with unsaved changes should request confirmation'
  );
  let confirmation;
  page.once('dialog', async (d) => {
    confirmation = d.type();
    await d.dismiss();
  });
  const allowed = await page.evaluate(() =>
    window.dispatchEvent(
      new Event('hr:workspace-draft-navigation', { cancelable: true })
    )
  );
  assert.equal(allowed, false);
  assert.equal(confirmation, 'confirm');
  assert.equal(await page.getByLabel('原籍地区／省邦').inputValue(), newValue);
  let routeConfirmation;
  page.once('dialog', async (dialog) => {
    routeConfirmation = dialog.type();
    await dialog.dismiss();
  });
  await page
    .locator('a[href^="/zh/hr-leave?"]')
    .evaluate((link) => link.click());
  await page.waitForTimeout(500);
  assert.equal(routeConfirmation, 'confirm');
  assert.ok(new URL(page.url()).pathname.endsWith('/hr'));
  assert.equal(await page.getByLabel('原籍地区／省邦').inputValue(), newValue);
  let unloaded;
  page.once('dialog', async (d) => {
    unloaded = d.type();
    await d.dismiss();
  });
  await page
    .reload({ waitUntil: 'domcontentloaded', timeout: 15000 })
    .catch(() => {});
  assert.equal(unloaded, 'beforeunload');
  assert.equal(await page.getByLabel('原籍地区／省邦').inputValue(), newValue);
  const [save] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.save')
    ),
    page.getByRole('button', { name: '保存草稿', exact: true }).click(),
  ]);
  assert.equal(save.status(), 200);
  await page.waitForFunction(
    () => !document.body.innerText.includes('正在保存')
  );
  assert.equal(
    await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),
    false
  );
  assert.equal(
    await page.evaluate(() =>
      window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      )
    ),
    true
  );
  console.log(
    JSON.stringify({
      synthetic: true,
      workspaceNavigationCanceled: true,
      routeNavigationCanceled: true,
      browserReloadCanceled: true,
      unsavedValuePreserved: true,
      guardClearsAfterSave: true,
    })
  );
  await context.close();
} finally {
  if (browser) await browser.close();
  await stopServer();
}
