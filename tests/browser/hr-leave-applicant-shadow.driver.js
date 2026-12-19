import assert from 'node:assert/strict';

/** Uses only a local synthetic company; edits remain unsaved in the browser. */
export async function verifyLeaveApplicantShadow(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const context = await browser.newContext({
    locale: 'en-SG',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookie]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const writes = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/hr/leave-management'))
      writes.push(r.postData() ?? '');
  });
  try {
    const url = new URL('/hr-leave', f.origin);
    url.searchParams.set('companyId', f.companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    await page.getByRole('button', { name: 'Policies and workflows' }).click();
    await page.getByRole('button', { name: 'Approval workflows' }).click();
    await page.getByRole('button', { name: 'New approval workflow' }).click();
    const form = page.locator('form').filter({
      has: page.getByRole('heading', { name: 'New approval workflow' }),
    });
    await form.getByRole('button', { name: 'Add route' }).click();
    await form.getByRole('button', { name: 'Add route' }).click();
    const routes = form
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: /Approval route/ }) });
    assert.equal(await routes.count(), 3);
    let first = routes.nth(0),
      second = routes.nth(1);
    await first
      .getByLabel('Route name', { exact: true })
      .fill('Synthetic broad');
    await second
      .getByLabel('Route name', { exact: true })
      .fill('Synthetic employee');
    await first
      .getByRole('button', { name: 'Add applicant condition' })
      .click();
    await first.getByLabel('Employee', { exact: true }).check();
    await first.getByLabel('HR', { exact: true }).check();
    await second
      .getByRole('button', { name: 'Add applicant condition' })
      .click();
    await second.getByLabel('Employee', { exact: true }).check();
    const warning =
      'Branch 2 is fully covered by earlier branch 1 and cannot be selected. Review their order and conditions.';
    await second.getByText(warning, { exact: true }).waitFor();
    await first.getByLabel('Employee', { exact: true }).uncheck();
    assert.equal(await second.getByText(warning, { exact: true }).count(), 0);
    await first.getByLabel('Employee', { exact: true }).check();
    await second.getByText(warning, { exact: true }).waitFor();
    await second.getByRole('button', { name: 'Move up' }).first().click();
    assert.equal(await form.getByText(warning, { exact: true }).count(), 0);
    first = routes.nth(0);
    second = routes.nth(1);
    await first.getByRole('button', { name: 'Move down' }).first().click();
    await second.getByText(warning, { exact: true }).waitFor();
    assert.equal(writes.length, 0);
    await page.screenshot({ path: f.screenshot, fullPage: true });
    return {
      broaderApplicantWarning: true,
      disjointRemovesWarning: true,
      reorderingUpdatesWarning: true,
      notSaved: true,
    };
  } finally {
    await context.close();
  }
}
