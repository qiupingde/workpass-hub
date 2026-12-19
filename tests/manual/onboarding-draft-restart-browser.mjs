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
  await page.getByRole('button', { name: /人员信息/ }).click();
  await page.getByLabel('原籍地区／省邦').waitFor();
  return { context, page };
}
const initialDb = createClient({ url: fixture.environment.DATABASE_URL });
const initialApplications = Number(
  (
    await initialDb.execute({
      sql: 'select count(*) as n from hr_application where company_id=?',
      args: [fixture.companyId],
    })
  ).rows[0].n
);
initialDb.close();
let browser;
try {
  await startServer();
  browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  let { context, page } = await openDraft(browser);
  await page.getByLabel('原籍地区／省邦').fill('Synthetic restart region');
  const [saved] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.save')
    ),
    page.getByRole('button', { name: '保存并退出', exact: true }).click(),
  ]);
  assert.equal(saved.status(), 200);
  assert.equal((await saved.json()).code, 0);
  await context.close();
  // A different authorized HR user takes over the same incomplete draft.
  ({ context, page } = await openDraft(browser, 'journey-hr'));
  assert.equal(
    await page.getByLabel('原籍地区／省邦').inputValue(),
    'Synthetic restart region'
  );
  await page.getByLabel('原籍地区／省邦').fill('Synthetic HR handover region');
  const [hrSaved] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.save')
    ),
    page.getByRole('button', { name: '保存并退出', exact: true }).click(),
  ]);
  assert.equal(hrSaved.status(), 200);
  assert.equal((await hrSaved.json()).code, 0);
  const secondCompany = await context.request.post(
    fixture.origin + '/api/hr/command',
    {
      data: {
        action: 'company.create',
        data: {
          name: 'Synthetic Second Company',
          idempotencyKey: 'restart-test-company-20261110',
        },
      },
      headers: { origin: fixture.origin },
    }
  );
  assert.equal(secondCompany.status(), 200);
  const secondCompanyId = (await secondCompany.json()).data.id;
  assert.notEqual(secondCompanyId, fixture.companyId);
  await context.close();
  const lookup = createClient({ url: fixture.environment.DATABASE_URL });
  const draftId = (
    await lookup.execute({
      sql: 'select id from hr_onboarding_draft where company_id=?',
      args: [fixture.companyId],
    })
  ).rows[0].id;
  lookup.close();
  const secondContext = await browser.newContext();
  const secondLogin = await secondContext.request.post(
    fixture.origin + '/api/auth/sign-in/email',
    {
      data: {
        email: fixture.actors.find((x) => x.id === 'journey-hr').email,
        password: fixture.password,
      },
      headers: { origin: fixture.origin },
    }
  );
  assert.equal(secondLogin.status(), 200);
  const foreignList = await secondContext.request.post(
    fixture.origin + '/api/hr/command',
    {
      data: { companyId: secondCompanyId, action: 'onboarding.list', data: {} },
      headers: { origin: fixture.origin },
    }
  );
  assert.equal(foreignList.status(), 200);
  assert.deepEqual((await foreignList.json()).data.drafts, []);
  const foreignGet = await secondContext.request.post(
    fixture.origin + '/api/hr/command',
    {
      data: {
        companyId: secondCompanyId,
        action: 'onboarding.get',
        data: { id: draftId },
      },
      headers: { origin: fixture.origin },
    }
  );
  assert.equal(foreignGet.status(), 404);
  assert.ok(!(await foreignGet.text()).includes('Synthetic Resume Example'));
  await secondContext.close();
  for (const actorId of ['journey-worker', 'journey-supervisor']) {
    const restricted = await browser.newContext();
    const login = await restricted.request.post(
      fixture.origin + '/api/auth/sign-in/email',
      {
        data: {
          email: fixture.actors.find((x) => x.id === actorId).email,
          password: fixture.password,
        },
        headers: { origin: fixture.origin },
      }
    );
    assert.equal(login.status(), 200);
    for (const [action, data] of [
      ['onboarding.list', {}],
      ['onboarding.get', { id: draftId }],
    ]) {
      const response = await restricted.request.post(
        fixture.origin + '/api/hr/command',
        {
          data: { companyId: fixture.companyId, action, data },
          headers: { origin: fixture.origin },
        }
      );
      assert.equal(response.status(), 403);
      assert.ok(!(await response.text()).includes('Synthetic Resume Example'));
    }
    await restricted.close();
  }
  await browser.close();
  browser = undefined;
  await stopServer();
  await startServer();
  browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  ({ context, page } = await openDraft(browser));
  assert.equal(
    await page.getByLabel('护照姓名').inputValue(),
    'Synthetic Resume Example'
  );
  assert.equal(
    await page.getByLabel('原籍地区／省邦').inputValue(),
    'Synthetic HR handover region'
  );
  assert.equal(await page.getByLabel('护照号码').inputValue(), '');
  await page.screenshot({ path: resolve(dir, 'restart.png'), fullPage: false });
  await context.close();
  const db = createClient({ url: fixture.environment.DATABASE_URL });
  try {
    const drafts = (
      await db.execute({
        sql: 'select status, person_id, application_id, data_json from hr_onboarding_draft where company_id=?',
        args: [fixture.companyId],
      })
    ).rows;
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].status, 'draft');
    assert.equal(drafts[0].person_id, null);
    assert.equal(drafts[0].application_id, null);
    assert.equal(
      JSON.parse(drafts[0].data_json).person.homeRegion,
      'Synthetic HR handover region'
    );
    const people = (
      await db.execute({
        sql: 'select count(*) as n from hr_person where company_id=?',
        args: [fixture.companyId],
      })
    ).rows[0];
    assert.equal(Number(people.n), 2);
    const applications = (
      await db.execute({
        sql: 'select count(*) as n from hr_application where company_id=?',
        args: [fixture.companyId],
      })
    ).rows[0];
    assert.equal(Number(applications.n), initialApplications);
  } finally {
    db.close();
  }
  console.log(
    JSON.stringify({
      synthetic: true,
      saved: true,
      restartedBrowserAndServer: true,
      freshLogin: true,
      hrHandover: true,
      employeeAndSupervisorDenied: true,
      foreignCompanyDenied: true,
      restoredNameAndRegion: true,
      missingPassportPreserved: true,
      noNewPersonOrApplication: true,
    })
  );
} finally {
  if (browser) await browser.close();
  await stopServer();
}
