import assert from 'node:assert/strict';

/** Uses a pre-created synthetic draft and an isolated local administrator. */
export async function editLegacyPayrollTranslation(browser, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await context.addCookies([fixture.adminCookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const url = new URL('/hr', fixture.origin);
    url.searchParams.set('companyId', fixture.companyId);
    await page.goto(url.href, { waitUntil: 'networkidle', timeout: 120000 });
    await page.getByRole('button', { name: 'Pay & advances' }).click();
    const row = page.locator('tr').filter({ hasText: '2026-09' });
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByText('Name translations', { exact: true }).click();
    await dialog.getByLabel('简体中文', { exact: true }).fill('合成奖金');
    await dialog.getByLabel('বাংলা', { exact: true }).fill('পরীক্ষা বোনাস');
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/command') &&
          r.request().postData()?.includes('payroll.save')
      ),
      dialog.getByRole('button', { name: 'Save record' }).click(),
    ]);
    assert.equal(response.status(), 200);
    const request = response.request().postDataJSON();
    assert.equal(request.data.labelTranslationFormat, 'v1');
    assert.equal(request.data.lines[0].labelTranslations.bn, 'পরীক্ষা বোনাস');
    await dialog.waitFor({ state: 'hidden' });
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByText('Name translations', { exact: true }).click();
    assert.equal(
      await dialog.getByLabel('বাংলা', { exact: true }).inputValue(),
      'পরীক্ষা বোনাস'
    );
    assert.equal(
      await dialog.getByLabel('简体中文', { exact: true }).inputValue(),
      '合成奖金'
    );
    if (fixture.screenshot)
      await dialog.screenshot({ path: fixture.screenshot });
    return { saved: true, reopened: true, chineseAndBengali: true };
  } finally {
    await context.close();
  }
}

export async function verifyLegacyPayrollTranslationPrint(browser, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1100, height: 1000 },
  });
  try {
    await context.addCookies([fixture.adminCookie]);
    const page = await context.newPage();
    const url = new URL('/api/hr/payslip', fixture.origin);
    url.searchParams.set('companyId', fixture.companyId);
    url.searchParams.set('id', fixture.payrollId);
    const response = await page.goto(url.href, {
      waitUntil: 'networkidle',
      timeout: 90000,
    });
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['content-language'], 'en, bn');
    await page
      .getByText('Synthetic bonus / পরীক্ষা বোনাস', { exact: true })
      .waitFor();
    await page.getByText('S$12.34', { exact: true }).first().waitFor();
    if (fixture.screenshot)
      await page.screenshot({ path: fixture.screenshot, fullPage: true });
    return { approvedTranslationVisible: true, amountVisible: true };
  } finally {
    await context.close();
  }
}

/** Read-only inspection of the fallback guidance in a synthetic draft. */
export async function verifyLegacyPayrollTranslationGuidance(browser, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  for (const [prefix, finance, edit, summary, guidance] of [
    [
      '',
      'Pay & advances',
      'Edit',
      'Name translations',
      'if missing, the English name is shown',
    ],
    ['/zh', '工资与预支', '编辑', '名称多语言', '缺少译名时显示英文名称'],
  ]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    try {
      await context.addCookies([fixture.adminCookie]);
      const page = await context.newPage();
      const url = new URL(`${prefix}/hr`, fixture.origin);
      url.searchParams.set('companyId', fixture.companyId);
      await page.goto(url.href, { waitUntil: 'networkidle', timeout: 90000 });
      await page.getByRole('button', { name: finance, exact: true }).click();
      const row = page.locator('tr').filter({ hasText: '2026-08' });
      await row.getByRole('button', { name: edit, exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByText(summary, { exact: true }).click();
      await dialog.getByText(guidance, { exact: false }).waitFor();
    } finally {
      await context.close();
    }
  }
  return { englishAndChineseGuidanceVisible: true };
}
