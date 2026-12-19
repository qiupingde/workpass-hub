import assert from 'node:assert/strict';

/** Mutates only the caller's explicitly isolated synthetic company. */
export async function runSameNameLeaveJourney(browser, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  assert.equal(fixture.employeeCookies.length, 2);
  const contexts = [];
  async function open(cookie) {
    const context = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1440, height: 1000 },
    });
    contexts.push(context);
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const url = new URL('/hr-leave', fixture.origin);
    url.searchParams.set('companyId', fixture.companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    return page;
  }
  async function post(page, action, click) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/mobile/leave') &&
          r.request().method() === 'POST' &&
          r.request().postData()?.includes(`"${action}"`)
      ),
      click(),
    ]);
    assert.equal(response.status(), 200, action);
    return response.json();
  }
  try {
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const worker = await open(fixture.employeeCookies[i]);
      const form = worker.locator('form').filter({
        has: worker.getByRole('heading', { name: 'New leave request' }),
      });
      await form.locator('input[type=date]').nth(0).fill('2030-03-01');
      await form.locator('input[type=date]').nth(1).fill('2030-03-01');
      await form
        .locator('textarea')
        .fill(`Synthetic same-name application ${i + 1}`);
      await form
        .getByRole('button', { name: 'Preview duration and approval route' })
        .click();
      await form
        .getByText(
          i === 0 ? 'Synthetic fallback route' : 'Synthetic selected route',
          { exact: false }
        )
        .first()
        .waitFor();
      const submitted = await post(worker, 'submit', () =>
        form.getByRole('button', { name: 'Submit for approval' }).click()
      );
      assert.ok(submitted.data?.id);
      ids.push(submitted.data.id);
    }
    const hr = await open(fixture.hrCookie);
    await hr.getByRole('button', { name: 'Team approvals' }).click();
    for (let i = 0; i < 2; i++) {
      const card = hr
        .locator('article')
        .filter({ hasText: `Synthetic same-name application ${i + 1}` });
      await card.waitFor();
      await card
        .getByLabel('Review note (required)')
        .fill('Synthetic independent approval');
      await post(hr, 'review', () =>
        card.getByRole('button', { name: 'Approve', exact: true }).click()
      );
      await card.getByText('Approved', { exact: false }).first().waitFor();
    }
    return {
      bothSubmitted: true,
      correctBranches: true,
      bothApproved: true,
      requestIds: ids,
    };
  } finally {
    for (const context of contexts) await context.close();
  }
}
