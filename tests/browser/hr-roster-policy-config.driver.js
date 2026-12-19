import assert from 'node:assert/strict';

/** Run only against a fresh, synthetic loopback tenant with a published workflow. */
export async function runRosterPolicyConfiguration(browser, fixture) {
  const { origin, companyId, hrCookie, synthetic } = fixture;
  const base = new URL(origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(synthetic, true);
  assert.ok(companyId);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US',
  });
  try {
    await context.addCookies([hrCookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const post = async (action, click) => {
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/hr/leave-management') &&
            r.request().method() === 'POST' &&
            r.request().postData()?.includes(`"${action}"`)
        ),
        click(),
      ]);
      assert.equal(response.status(), 200, action);
    };
    const url = new URL('/hr-leave', base);
    url.searchParams.set('companyId', companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    await page.getByRole('button', { name: 'Policies and workflows' }).click();
    await page.getByRole('button', { name: 'Leave policies' }).click();
    await page
      .getByText(
        'Test environment only: this switch affects new shift-based leave requests for this company.'
      )
      .waitFor();
    await page
      .getByRole('region', { name: 'Shift-based leave' })
      .locator('select')
      .selectOption('enabled');
    await post('rosterFeature.save', () =>
      page.getByRole('button', { name: 'Save setting' }).click()
    );
    await page.getByRole('button', { name: 'New leave policy' }).click();
    await page
      .getByLabel('Name', { exact: true })
      .fill('Synthetic Browser Policy');
    await page.getByLabel('Policy code').fill('BROWSER-QA');
    await page.getByLabel('Use scheduled shifts').check();
    await page.getByLabel('Year charged').selectOption('natural_date');
    await post('policy.save', () =>
      page.getByRole('button', { name: 'Save draft' }).click()
    );
    const card = page
      .locator('article')
      .filter({ hasText: 'Synthetic Browser Policy' });
    await card.waitFor();
    await post('policy.publish', () =>
      card.getByRole('button', { name: 'Publish this revision' }).click()
    );
    await card.getByText(/Published/).waitFor();
    return {
      tenantSetting: 'passed',
      policyDraft: 'passed',
      policyPublication: 'passed',
    };
  } finally {
    await context.close();
  }
}
