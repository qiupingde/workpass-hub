import assert from 'node:assert/strict';

/** Synthetic company only; optional publication modifies that company's workflow. */
export async function verifySameNameWorkflowPreview(browser, fixture) {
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
      .fill('Synthetic same-name workflow');
    await form.getByRole('button', { name: 'Add route' }).click();
    const routes = form
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: /Approval route/ }) });
    assert.equal(await routes.count(), 2);
    const special = routes.nth(0),
      fallback = routes.nth(1);
    await special
      .getByLabel('Route name', { exact: true })
      .fill('Synthetic selected route');
    await fallback
      .getByLabel('Route name', { exact: true })
      .fill('Synthetic fallback route');
    await special
      .getByLabel('Step name', { exact: true })
      .fill('Synthetic selected HR');
    await fallback
      .getByLabel('Step name', { exact: true })
      .fill('Synthetic fallback HR');
    await special
      .getByRole('button', { name: 'Add applicant condition' })
      .click();
    await special.getByLabel('Employee attribute').selectOption('personId');
    const [firstPerson, secondPerson] = fixture.personLabels ?? [
      'Synthetic Same Name · QA001',
      'Synthetic Same Name · QA002',
    ];
    await special.getByLabel(secondPerson, { exact: true }).check();
    assert.equal(
      await special.getByLabel(firstPerson, { exact: true }).isChecked(),
      false
    );
    const preview = page.getByRole('region', { name: 'Test this workflow' });
    await preview.getByLabel('First leave date').fill('2030-03-01');
    await preview.getByLabel('Last leave date').fill('2030-03-01');
    for (const [label, route, expectedId] of [
      [secondPerson, 'Synthetic selected route', fixture.personIds?.[1]],
      [firstPerson, 'Synthetic fallback route', fixture.personIds?.[0]],
    ]) {
      await preview.getByLabel('Actual leave employee').selectOption({ label });
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/hr/leave-management') &&
            r.request().postData()?.includes('workflow.preview')
        ),
        preview
          .getByRole('button', { name: 'Test route and approvers' })
          .click(),
      ]);
      assert.equal(response.status(), 200);
      if (expectedId) {
        const request = response.request().postDataJSON().data;
        assert.equal(request.personId, expectedId);
        assert.deepEqual(
          request.definition.routes[0].applicant.rules[0].values,
          [fixture.personIds[1]]
        );
      }
      await preview.getByText(route, { exact: false }).first().waitFor();
    }
    if (fixture.screenshot) await form.screenshot({ path: fixture.screenshot });
    if (fixture.publish === true) {
      const [saved] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/hr/leave-management') &&
            r.request().postData()?.includes('workflow.save')
        ),
        form.getByRole('button', { name: 'Save draft' }).click(),
      ]);
      assert.equal(saved.status(), 200);
      const record = page
        .locator('article')
        .filter({ hasText: 'Synthetic same-name workflow' });
      await record
        .getByRole('button', { name: 'Publish this revision' })
        .waitFor();
      const [published] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/hr/leave-management') &&
            r.request().postData()?.includes('workflow.publish')
        ),
        record.getByRole('button', { name: 'Publish this revision' }).click(),
      ]);
      assert.equal(published.status(), 200);
      await record.getByText(/Published/).waitFor();
    }
    return {
      sameNamesDisambiguated: true,
      selectedAndFallbackRoutesVerified: true,
      published: fixture.publish === true,
    };
  } finally {
    await context.close();
  }
}
