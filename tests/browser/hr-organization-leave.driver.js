import assert from 'node:assert/strict';

/** All actors, policy, dates, balances and names must be synthetic. */
export async function runDepartmentLeaveJourney(browser, fixture) {
  const {
    origin,
    companyId,
    personId,
    adminCookie,
    workerCookie,
    hrCookie,
    date,
    reason,
    workflowName,
    synthetic,
  } = fixture;
  const base = new URL(origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(synthetic, true);
  assert.ok(companyId && personId && /^\d{4}-\d{2}-\d{2}$/.test(date));
  assert.ok(
    reason.startsWith('Synthetic ') && workflowName.startsWith('Synthetic ')
  );
  const contexts = [];
  const open = async (cookie) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: 'en-US',
    });
    contexts.push(context);
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const url = new URL('/hr-leave', base);
    url.searchParams.set('companyId', companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 120000,
    });
    return page;
  };
  const post = async (page, endpoint, action, click) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes(endpoint) &&
          r.request().method() === 'POST' &&
          r.request().postData()?.includes(`"${action}"`)
      ),
      click(),
    ]);
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  try {
    const admin = await open(adminCookie);
    await admin.getByRole('button', { name: 'Policies and workflows' }).click();
    await admin.getByRole('button', { name: 'Approval workflows' }).click();
    await admin.getByRole('button', { name: 'New approval workflow' }).click();
    const form = admin.locator('form').filter({
      has: admin.getByRole('heading', { name: 'New approval workflow' }),
    });
    await form.getByLabel('Name', { exact: true }).fill(workflowName);
    await form.getByRole('button', { name: 'Add route' }).click();
    const routes = form
      .locator('section')
      .filter({ has: admin.getByRole('heading', { name: /Approval route/ }) });
    assert.equal(await routes.count(), 2);
    const special = routes.nth(0),
      fallback = routes.nth(1);
    const selectedName = workflowName + ' department';
    const fallbackName = workflowName + ' fallback';
    await special.getByLabel('Route name', { exact: true }).fill(selectedName);
    await special
      .getByLabel('Step name', { exact: true })
      .fill('Synthetic Department HR');
    await special
      .getByRole('button', { name: 'Add applicant condition' })
      .click();
    await special.getByLabel('Employee attribute').selectOption('departmentId');
    await special.getByLabel('Synthetic Operations').check();
    await fallback.getByLabel('Route name', { exact: true }).fill(fallbackName);
    await fallback
      .getByLabel('Step name', { exact: true })
      .fill('Synthetic Other HR');
    const preview = admin.getByRole('region', { name: 'Test this workflow' });
    await preview.getByLabel('Actual leave employee').selectOption(personId);
    await preview.getByLabel('First leave date').fill(date);
    await preview.getByLabel('Last leave date').fill(date);
    await post(admin, '/api/hr/leave-management', 'workflow.preview', () =>
      preview.getByRole('button', { name: 'Test route and approvers' }).click()
    );
    await preview.getByText(selectedName, { exact: false }).first().waitFor();
    await preview
      .getByLabel('Actual leave employee')
      .selectOption({ label: 'Synthetic Supervisor' });
    await post(admin, '/api/hr/leave-management', 'workflow.preview', () =>
      preview.getByRole('button', { name: 'Test route and approvers' }).click()
    );
    await preview.getByText(fallbackName, { exact: false }).first().waitFor();
    await post(admin, '/api/hr/leave-management', 'workflow.save', () =>
      form.getByRole('button', { name: 'Save draft' }).click()
    );
    const workflow = admin.locator('article').filter({ hasText: workflowName });
    await workflow.waitFor();
    await post(admin, '/api/hr/leave-management', 'workflow.publish', () =>
      workflow.getByRole('button', { name: 'Publish this revision' }).click()
    );
    await workflow.getByText(/Published/).waitFor();
    const worker = await open(workerCookie);
    const request = worker.locator('form').filter({
      has: worker.getByRole('heading', { name: 'New leave request' }),
    });
    await request.locator('input[type=date]').nth(0).fill(date);
    await request.locator('input[type=date]').nth(1).fill(date);
    await request.locator('textarea').fill(reason);
    await request
      .getByRole('button', { name: 'Preview duration and approval route' })
      .click();
    await request.getByText(selectedName, { exact: false }).first().waitFor();
    const submitted = await post(worker, '/api/hr/mobile/leave', 'submit', () =>
      request.getByRole('button', { name: 'Submit for approval' }).click()
    );
    assert.ok(submitted.data?.id);
    const hr = await open(hrCookie);
    await hr.getByRole('button', { name: 'Team approvals' }).click();
    const item = hr.locator('article').filter({ hasText: reason });
    await item.waitFor();
    await item
      .getByLabel('Review note (required)')
      .fill('Synthetic department HR approval');
    await post(hr, '/api/hr/mobile/leave', 'review', () =>
      item.getByRole('button', { name: 'Approve', exact: true }).click()
    );
    await item.getByText('Approved', { exact: false }).first().waitFor();
    return {
      workflow: 'passed',
      bothPreviews: 'passed',
      submit: 'passed',
      independentHrApproval: 'passed',
    };
  } finally {
    for (const context of contexts) await context.close();
  }
}
