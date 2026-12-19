import assert from 'node:assert/strict';

/** The fixture must reference a synthetic local payroll and an isolated admin session. */
export async function verifyLegacyPayslipDates(browser, fixture) {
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
      .getByRole('heading', { name: 'Payroll statement / বেতন বিবরণ' })
      .waitFor();
    assert.match(
      await page.locator('p').filter({ hasText: 'UEN' }).innerText(),
      /UEN —/
    );
    assert.match(
      await page.locator('p').filter({ hasText: 'Personnel code' }).innerText(),
      /: —$/
    );
    assert.match(
      await page.locator('p').filter({ hasText: 'Approved at' }).innerText(),
      /[0-9].* SGT$/
    );
    assert.match(
      await page.locator('p').filter({ hasText: 'Salary period' }).innerText(),
      /October 2026/
    );
    const date = page.locator('time[datetime="2026-10-31"]');
    assert.equal(await date.count(), 1);
    assert.equal(await date.innerText(), '31 October 2026');
    await page.getByText('Synthetic payment', { exact: false }).waitFor();
    await page.getByText('S$250.00', { exact: false }).first().waitFor();
    if (fixture.screenshot)
      await page.screenshot({ path: fixture.screenshot, fullPage: true });
    return {
      englishAndBengali: true,
      periodCorrect: true,
      paymentDateCorrect: true,
      paymentAmountVisible: true,
    };
  } finally {
    await context.close();
  }
}
