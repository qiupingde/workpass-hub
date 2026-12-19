import assert from 'node:assert/strict';

/** Only a synthetic localhost fixture may supply the history insertion callback. */
export async function verifyPayrollImportCapacity(browser, fixture) {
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
    await panel
      .getByText('Employee matched', { exact: false })
      .first()
      .waitFor();
    await fixture.addSyntheticHistory();
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/payroll-import-preview') &&
          r.url().includes('mode=preview')
      ),
      check.click(),
    ]);
    assert.equal(response.status(), 409);
    await panel
      .getByRole('alert')
      .getByText(
        'Too many records for this preview. Try a smaller workbook or ask an administrator to review the records.'
      )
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
    return {
      realCapacityResponse: true,
      oldResultCleared: true,
      mappingPreserved: true,
    };
  } finally {
    await context.close();
  }
}
