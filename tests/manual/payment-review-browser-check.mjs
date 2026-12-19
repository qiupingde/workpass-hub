import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';

const fixture = JSON.parse(
  await readFile(
    resolve('work/payment-review-browser-qa/private-fixture.json'),
    'utf8'
  )
);
assert.equal(fixture.synthetic, true);
assert.equal(fixture.origin, 'http://127.0.0.1:3591');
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
      data: {
        email: 'synthetic-maker@example.test',
        password: fixture.password,
      },
      headers: { origin: fixture.origin },
      timeout: 120000,
    }
  );
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  await page.goto(
    `${fixture.origin}/zh/hr-payroll-settlement?companyId=${encodeURIComponent(fixture.companyId)}`,
    { waitUntil: 'domcontentloaded', timeout: 120000 }
  );
  await page
    .getByText('付款复核（仅测试）', { exact: true })
    .waitFor({ timeout: 120000 });
  await page
    .locator('article')
    .filter({ hasText: fixture.personName })
    .getByRole('button', { name: '查看明细' })
    .click();
  await page
    .getByRole('button', { name: '付款历史', exact: true })
    .click({ timeout: 60000 });
  await page
    .getByRole('button', { name: '提交付款复核', exact: true })
    .waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: '提交付款复核', exact: true }).click();
  await page.getByLabel('金额（SGD）').fill('60.00');
  await page.getByLabel('付款日期').fill('2020-02-01');
  await page.getByLabel('参考信息').fill('Synthetic only');
  await page.getByRole('checkbox', { name: '草稿不会登记付款。' }).check();
  const [draftResponse] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('payment.review.draft'),
      { timeout: 60000 }
    ),
    page.getByRole('button', { name: '确认', exact: true }).click(),
  ]);
  if (draftResponse.status() !== 200)
    console.log(
      'Synthetic draft failed:',
      draftResponse.status(),
      await draftResponse.text()
    );
  assert.equal(draftResponse.status(), 200);
  const auditDb = createClient({ url: fixture.environment.DATABASE_URL });
  try {
    const rows = (
      await auditDb.execute({
        sql: 'select status from hr_payment_review_candidate where company_id=? and payroll_id=?',
        args: [fixture.companyId, fixture.validPayrollId],
      })
    ).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'pending');
    assert.equal(
      (
        await auditDb.execute({
          sql: 'select id from hr_payment where company_id=? and payroll_id=?',
          args: [fixture.companyId, fixture.validPayrollId],
        })
      ).rows.length,
      0
    );
  } finally {
    auditDb.close();
  }
  await page.getByRole('button', { name: '工资记录', exact: true }).click();
  await page.getByText('付款复核（仅测试）', { exact: true }).click();
  const makerCard = page
    .locator('article')
    .filter({ hasText: fixture.personName })
    .filter({ hasText: '$60.00' });
  await makerCard.waitFor({ timeout: 60000 });
  assert.equal(
    await makerCard.getByRole('button', { name: '批准并登记' }).count(),
    0
  );
  assert.equal(
    await makerCard.getByRole('button', { name: '取消草稿' }).count(),
    1
  );
  await context.close();
  const checkerContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const checkerLogin = await checkerContext.request.post(
    fixture.origin + '/api/auth/sign-in/email',
    {
      data: {
        email: 'synthetic-checker@example.test',
        password: fixture.password,
      },
      headers: { origin: fixture.origin },
      timeout: 120000,
    }
  );
  assert.equal(checkerLogin.status(), 200);
  const checkerPage = await checkerContext.newPage();
  await checkerPage.goto(
    `${fixture.origin}/zh/hr-payroll-settlement?companyId=${encodeURIComponent(fixture.companyId)}`,
    { waitUntil: 'domcontentloaded', timeout: 120000 }
  );
  await checkerPage
    .getByText('付款复核（仅测试）', { exact: true })
    .waitFor({ timeout: 120000 });
  await checkerPage.getByText('付款复核（仅测试）', { exact: true }).click();
  const card = checkerPage
    .locator('article')
    .filter({ hasText: fixture.personName })
    .filter({ hasText: '$60.00' });
  await card.waitFor({ timeout: 60000 });
  assert.equal(await card.getByRole('button', { name: '取消草稿' }).count(), 0);
  const approve = card.getByRole('button', { name: '批准并登记', exact: true });
  assert.equal(await approve.isDisabled(), true);
  await card.getByLabel('我确认这会登记付款记录，但不会转账。').check();
  await checkerPage.screenshot({
    path: 'docs/requirements-acceptance-2026-10-29/evidence/payment-review-checker-web-20261110.png',
    fullPage: true,
  });
  const [response] = await Promise.all([
    checkerPage.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/command') &&
        r.request().postData()?.includes('payment.review.approve'),
      { timeout: 60000 }
    ),
    approve.click(),
  ]);
  if (response.status() !== 200)
    console.log(
      'Synthetic approval failed:',
      response.status(),
      await response.text()
    );
  assert.equal(response.status(), 200);
  console.log(
    JSON.stringify({
      makerCannotApprove: true,
      checkerCannotCancel: true,
      confirmationRequired: true,
      approvalHttp: response.status(),
    })
  );
} finally {
  await browser.close();
}
