import assert from 'node:assert/strict';

/** Synthetic local preview only; no workflow or application is saved. */
export async function verifySameNameApprover(browser, fixture) {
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
      `${fixture.origin}/hr-leave?companyId=${encodeURIComponent(fixture.companyId)}`,
      { waitUntil: 'domcontentloaded', timeout: 90000 }
    );
    await page.getByRole('button', { name: 'Policies and workflows' }).click();
    await page.getByRole('button', { name: 'Approval workflows' }).click();
    await page.getByRole('button', { name: 'New approval workflow' }).click();
    const form = page.locator('form').filter({
      has: page.getByRole('heading', { name: 'New approval workflow' }),
    });
    await form
      .getByLabel('Name', { exact: true })
      .fill('Synthetic reviewer test');
    await form
      .getByLabel('Route name', { exact: true })
      .fill('Synthetic route');
    await form.getByLabel('Step name', { exact: true }).fill('Synthetic stage');
    await form.getByLabel('Approver source').selectOption('users');
    await form.getByLabel('Synthetic Same Reviewer · HR · HRQA2').check();
    assert.equal(
      await form.getByLabel('Synthetic Same Reviewer · HR · HRQA1').isChecked(),
      false
    );
    const preview = page.getByRole('region', { name: 'Test this workflow' });
    await preview
      .getByLabel('Actual leave employee')
      .selectOption({ label: 'Synthetic worker' });
    await preview.getByLabel('First leave date').fill('2030-03-01');
    await preview.getByLabel('Last leave date').fill('2030-03-01');
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/leave-management') &&
          r.request().postData()?.includes('workflow.preview')
      ),
      preview.getByRole('button', { name: 'Test route and approvers' }).click(),
    ]);
    assert.equal(response.status(), 200);
    const json = await response.json();
    assert.deepEqual(
      json.data.stages[0].approvers.map((a) => a.userId),
      [fixture.expectedReviewerId]
    );
    await preview
      .getByText('Synthetic Same Reviewer · HR · HRQA2', { exact: false })
      .waitFor();
    if (fixture.screenshot) await form.screenshot({ path: fixture.screenshot });
    if (fixture.previewScreenshot)
      await preview.screenshot({ path: fixture.previewScreenshot });
    return { bothReviewersIdentifiable: true, chosenReviewerVerified: true };
  } finally {
    await context.close();
  }
}
