import assert from 'node:assert/strict';

/** Read-only browser regression. Caller supplies an authenticated synthetic employee and approved leave. */
export async function checkLeaveTenantHydration(page, { origin, companyId }) {
  const base = new URL(origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.ok(companyId);
  const errors = [];
  const onConsole = (message) => {
    if (/hydration|hydrated but|didn.t match the client/i.test(message.text()))
      errors.push(message.text());
  };
  const onError = (error) => {
    if (/hydration|hydrated/i.test(error.message)) errors.push(error.message);
  };
  page.on('console', onConsole);
  page.on('pageerror', onError);
  try {
    const url = new URL('/hr-leave', base);
    url.searchParams.set('companyId', companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    await page.getByRole('heading', { name: 'New leave request' }).waitFor();
    const back = page.getByRole('link', { name: 'Back to HR workspace' });
    assert.equal(
      new URL(await back.getAttribute('href'), base).searchParams.get(
        'companyId'
      ),
      companyId
    );
    await page
      .getByRole('link', { name: 'Request approved leave revocation' })
      .click();
    await page.waitForURL('**/hr-leave-entitlements?**');
    await page
      .getByRole('heading', { name: 'Request approved leave revocation' })
      .waitFor();
    const entitlementsBack = page.getByRole('link', {
      name: 'Back to HR workspace',
    });
    assert.equal(
      new URL(
        await entitlementsBack.getAttribute('href'),
        base
      ).searchParams.get('companyId'),
      companyId
    );
    const reason = page.locator('textarea');
    await reason.fill('Synthetic unsent draft');
    await page.waitForTimeout(1000);
    assert.equal(await reason.inputValue(), 'Synthetic unsent draft');
    assert.equal(
      errors.length,
      0,
      'Hydration reported a client/server mismatch'
    );
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onError);
  }
}
