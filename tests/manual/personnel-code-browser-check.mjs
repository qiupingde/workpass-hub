import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const fixture = JSON.parse(
  await readFile(
    resolve('work/personnel-code-browser-qa/private-fixture.json'),
    'utf8'
  )
);
const suffix = process.env.WORKPASS_PROBE_SUFFIX || '624';
assert.match(suffix, /^\d{3,6}$/);
assert.equal(fixture.synthetic, true);
assert.equal(fixture.origin, 'http://127.0.0.1:3588');
const require = createRequire(
  resolve(process.env.WORKPASS_PLAYWRIGHT_DIR, 'package.json')
);
const { chromium } = require('playwright');
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const login = await context.request.post(
    fixture.origin + '/api/auth/sign-in/email',
    {
      data: { email: fixture.email, password: fixture.password },
      headers: { origin: fixture.origin },
    }
  );
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  await page.goto(
    `${fixture.origin}/zh/hr?companyId=${encodeURIComponent(fixture.companyId)}`,
    { waitUntil: 'domcontentloaded' }
  );
  await page.waitForTimeout(4000);
  await page
    .getByTestId('hr-sidebar-nav')
    .getByRole('button', { name: '人员档案', exact: true })
    .click();
  await page.getByRole('button', { name: '建档草稿', exact: true }).click();
  await page
    .getByRole('button', {
      name: `Synthetic Duplicate Worker ${suffix}`,
      exact: false,
    })
    .click();
  await page.waitForTimeout(500);
  for (const name of ['出生日期', '护照到期日'])
    await page
      .getByRole('group', { name: `${name} 核对状态` })
      .getByRole('button', { name: '已核对', exact: true })
      .click();
  for (const name of ['学历', '来源原件']) {
    await page
      .getByRole('group', { name: `${name} 核对状态` })
      .getByRole('button', { name: '后续补充', exact: true })
      .click();
    await page
      .getByLabel(`${name} 后续补充原因或核对备注`)
      .fill('Synthetic follow-up');
  }
  await page.getByRole('checkbox').check();
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.commit')
    ),
    page.getByRole('button', { name: '确认完成建档', exact: true }).click(),
  ]);
  assert.equal(response.status(), 409);
  assert.equal((await response.json()).message, '该工号已被其他人员使用。');
  const alert = page
    .getByRole('alert')
    .filter({ hasText: '该工号已被其他人员使用。' });
  await alert.waitFor();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('role') === 'alert'
  );
  const box = await alert.boundingBox();
  assert.ok(
    box && box.y >= 0 && box.y + box.height <= 900,
    'Error must be visible in the viewport'
  );
  await page.screenshot({
    path: 'docs/requirements-acceptance-2026-10-29/evidence/personnel-code-duplicate-web-20261110.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: /人员信息/ }).click();
  await page.locator('#personnelCode').fill(`SYN${suffix}`);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /完整性核对/ }).click();
  await page.getByRole('checkbox').check();
  const [retry] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('onboarding.commit')
    ),
    page.getByRole('button', { name: '确认完成建档', exact: true }).click(),
  ]);
  assert.equal(retry.status(), 200);
  const result = await retry.json();
  assert.equal(result.data.status, 'committed');
  assert.equal(result.data.data.person.personnelCode, `SYN${suffix}`);
  assert.ok(result.data.personId && result.data.applicationId);
  console.log(
    JSON.stringify({
      duplicateRejected: true,
      chineseErrorVisible: true,
      correctedCommit: true,
      personCreated: !!result.data.personId,
      applicationCreated: !!result.data.applicationId,
    })
  );
} finally {
  await browser.close();
}
