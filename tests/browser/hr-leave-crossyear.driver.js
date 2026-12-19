import assert from 'node:assert/strict';

/** Synthetic loopback fixture only. Both roles and the policy must already exist. */
export async function runCrossYearLeaveJourney(browser, fixture) {
  const { origin, companyId, workerCookie, hrCookie, reason } = fixture;
  const base = new URL(origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.ok(companyId && reason.startsWith('Synthetic '));
  const contexts = [];
  const open = async (cookie, path) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: 'en-US',
    });
    contexts.push(context);
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const url = new URL(path, base);
    url.searchParams.set('companyId', companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    return page;
  };
  const post = (page, endpoint, action, button) =>
    Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes(endpoint) &&
          r.request().method() === 'POST' &&
          r.request().postData()?.includes(`"${action}"`),
        { timeout: 90000 }
      ),
      button.click(),
    ]).then(([response]) => {
      assert.equal(response.status(), 200);
      return response.json();
    });
  try {
    const worker = await open(workerCookie, '/hr-leave');
    let yearHeader;
    worker.on('request', (r) => {
      if (
        r.url().includes('/api/hr/leave-management?') &&
        r.url().includes('view=preview')
      )
        yearHeader = r.headers()['x-workpass-leave-year-breakdown'];
    });
    const form = worker.locator('form').filter({
      has: worker.getByRole('heading', { name: 'New leave request' }),
    });
    await form.waitFor();
    await form.locator('input[type=date]').nth(0).fill('2026-12-31');
    await form.locator('input[type=date]').nth(1).fill('2026-12-31');
    await form.locator('textarea').fill(reason);
    await form
      .getByRole('button', { name: 'Preview duration and approval route' })
      .click();
    await form.getByText('2027', { exact: false }).first().waitFor();
    const preview = await form.innerText();
    for (const value of ['2026', '2027', '90', '360', '900'])
      assert.ok(preview.includes(value));
    assert.equal(yearHeader, 'v1');
    const submitted = await post(
      worker,
      '/api/hr/mobile/leave',
      'submit',
      form.getByRole('button', { name: 'Submit for approval' })
    );
    assert.ok(submitted.data?.id);
    await worker.getByText(reason, { exact: false }).first().waitFor();

    const hr = await open(hrCookie, '/hr-leave');
    await hr.getByRole('button', { name: 'Team approvals' }).click();
    const card = hr.locator('article').filter({ hasText: reason });
    await card.waitFor();
    await card
      .getByLabel('Review note (required)')
      .fill('Synthetic HR browser approval');
    await post(
      hr,
      '/api/hr/mobile/leave',
      'review',
      card.getByRole('button', { name: 'Approve', exact: true })
    );
    await card.getByText('Approved', { exact: false }).first().waitFor();

    await worker.reload({ waitUntil: 'domcontentloaded' });
    const approved = worker.locator('article').filter({ hasText: reason });
    await approved
      .getByRole('link', { name: 'Request approved leave revocation' })
      .click();
    await worker.waitForURL('**/hr-leave-entitlements?**');
    await worker
      .getByRole('heading', { name: 'Request approved leave revocation' })
      .waitFor();
    const revocationReason = reason + ' return';
    await worker.locator('textarea').fill(revocationReason);
    const requested = await post(
      worker,
      '/api/hr/leave-entitlements',
      'revocation.request',
      worker.getByRole('button', { name: 'Request approved leave revocation' })
    );
    assert.ok(requested.data?.id);

    const reviewer = await open(hrCookie, '/hr-leave-entitlements');
    await reviewer
      .getByRole('button', { name: 'Approved leave revocations' })
      .click();
    await reviewer.getByRole('button', { name: 'Review scope' }).click();
    const pending = reviewer.locator('article').filter({ hasText: 'Pending' });
    await pending.waitFor();
    assert.equal(await pending.count(), 1);
    await pending.getByRole('button', { name: 'Open revocation' }).click();
    await reviewer.getByText(revocationReason, { exact: false }).waitFor();
    await reviewer
      .locator('textarea')
      .fill('Synthetic HR browser return approval');
    await post(
      reviewer,
      '/api/hr/leave-entitlements',
      'revocation.review',
      reviewer.getByRole('button', { name: 'Approve revocation and refund' })
    );
    await reviewer.getByText('Approved', { exact: true }).first().waitFor();
    return {
      preview: 'passed',
      submit: 'passed',
      approval: 'passed',
      revocation: 'passed',
      independentHrReview: 'passed',
    };
  } finally {
    for (const context of contexts) await context.close();
  }
}
