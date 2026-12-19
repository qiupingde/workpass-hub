import assert from 'node:assert/strict';

/** Read and acknowledge an unacknowledged synthetic roster leave notice on a loopback server. */
export async function runRosterNotificationJourney(browser, fixture) {
  const { origin, companyId, cookie, employeeName, leaveReason, synthetic } =
    fixture;
  const base = new URL(origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(synthetic, true);
  assert.ok(companyId && leaveReason.startsWith('Synthetic '));
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const url = new URL('/hr', base);
    url.searchParams.set('companyId', companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    await page.getByRole('button', { name: 'Notification centre' }).click();
    const dialog = page.getByRole('dialog');
    const card = dialog.locator('article').filter({ hasText: employeeName });
    await card.getByText('Approved', { exact: false }).waitFor();
    const post = async (action, click) => {
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/hr/notifications') &&
            r.request().method() === 'POST' &&
            r.request().postData()?.includes(`"${action}"`)
        ),
        click(),
      ]);
      assert.equal(response.status(), 200);
      assert.equal(
        response.request().headers()['x-workpass-leave-format'],
        'roster-v2'
      );
    };
    await post('refresh', () =>
      dialog.getByRole('button', { name: 'Refresh reminders' }).click()
    );
    await post('acknowledge', () =>
      card.getByRole('button', { name: 'Acknowledge' }).click()
    );
    const [source] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/notifications?') &&
          r.url().includes('source=')
      ),
      card.getByRole('button', { name: 'Open record' }).click(),
    ]);
    assert.equal(source.status(), 200);
    assert.equal(
      source.request().headers()['x-workpass-leave-format'],
      'roster-v2'
    );
    await page.waitForURL('**/hr-leave?**');
    await page.getByText(leaveReason, { exact: false }).first().waitFor();
    return {
      list: 'passed',
      refresh: 'passed',
      acknowledge: 'passed',
      source: 'passed',
      deepLink: 'passed',
    };
  } finally {
    await context.close();
  }
}
