import assert from 'node:assert/strict';

/** Synthetic workbook and isolated localhost service only. The conflict is injected. */
export async function verifyPayrollImportStaleRecovery(browser, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await context.addCookies([fixture.adminCookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(
      `${fixture.origin}/hr-payroll-settlement?companyId=${encodeURIComponent(fixture.companyId)}`,
      { waitUntil: 'domcontentloaded' }
    );
    await page.getByRole('button', { name: 'Payroll file preview' }).click();
    const panel = page.getByRole('region', { name: 'Payroll file preview' });
    await panel.locator('input[type=file]').setInputFiles(fixture.workbook);
    await panel.getByRole('button', { name: 'Read workbook' }).click();
    const field = (label) =>
      panel
        .locator('label')
        .filter({ has: page.getByText(label, { exact: true }) });
    await field('Worksheet').locator('select').selectOption('rId1');
    await field('Header row').locator('input').fill('1');
    for (const [label, value] of [
      ['Employee number', '0'],
      ['Payroll month', '1'],
      ['Gross pay', '2'],
      ['Deductions', '3'],
    ])
      await field(label).locator('select').selectOption(value);
    const check = panel.getByRole('button', { name: 'Check rows' });
    await check.click();
    await panel.getByRole('heading', { name: 'Review result' }).waitFor();
    let injected = false;
    await page.route('**/api/hr/payroll-import-preview?*', async (route) => {
      if (!injected && route.request().url().includes('mode=preview')) {
        injected = true;
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            code: -1,
            message: 'Synthetic conflict',
            reasonCode: 'payroll_import_source_changed',
          }),
        });
      } else await route.continue();
    });
    await check.click();
    await panel
      .getByRole('alert')
      .getByText('Employee or payroll records changed. Check the rows again.')
      .waitFor();
    assert.equal(
      await panel.getByRole('heading', { name: 'Review result' }).count(),
      0
    );
    assert.equal(await check.isEnabled(), true);
    for (const [label, value] of [
      ['Employee number', '0'],
      ['Payroll month', '1'],
      ['Gross pay', '2'],
      ['Deductions', '3'],
    ])
      assert.equal(await field(label).locator('select').inputValue(), value);
    if (fixture.screenshot)
      await panel.screenshot({ path: fixture.screenshot });
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/payroll-import-preview') &&
          r.url().includes('mode=preview')
      ),
      check.click(),
    ]);
    assert.equal(response.status(), 200);
    await panel.getByRole('heading', { name: 'Review result' }).waitFor();
    assert.equal(injected, true);
    return {
      injectedConflictShown: true,
      mappingPreserved: true,
      realRetrySucceeded: true,
    };
  } finally {
    await context.close();
  }
}
