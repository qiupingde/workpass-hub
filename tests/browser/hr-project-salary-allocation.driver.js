import assert from 'node:assert/strict';

/** Real browser against a separately prepared synthetic tenant and isolated service. */
export async function verifyProjectSalaryJourney(page, fixture) {
  const origin = new URL(fixture.origin);
  assert.equal(origin.hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const target = new URL('/zh/hr-payroll-settlement', origin);
  target.searchParams.set('companyId', fixture.companyId);
  target.searchParams.set('id', fixture.payrollId);
  await page.goto(target.href, {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  const panel = page
    .locator('section')
    .filter({
      has: page.getByRole('button', { name: '项目工资分配', exact: true }),
    })
    .last();
  await panel
    .getByRole('button', { name: '项目工资分配', exact: true })
    .click({ timeout: 90000 });
  await panel
    .getByRole('button', { name: '分配项目', exact: true })
    .click({ timeout: 90000 });
  await panel.getByRole('button', { name: '添加项目', exact: true }).click();
  await panel
    .getByLabel('项目 1', { exact: true })
    .selectOption(fixture.projects[0]);
  await panel.getByLabel('金额（新元） 1', { exact: true }).fill('1200.00');
  await panel.getByRole('button', { name: '添加项目', exact: true }).click();
  await panel
    .getByLabel('项目 2', { exact: true })
    .selectOption(fixture.projects[1]);
  await panel.getByLabel('金额（新元） 2', { exact: true }).fill('500.00');
  let rejectedNavigation = false;
  page.once('dialog', async (dialog) => {
    assert.equal(dialog.type(), 'confirm');
    rejectedNavigation = true;
    await dialog.dismiss();
  });
  await page.getByRole('button', { name: '工资记录', exact: true }).click();
  assert.equal(rejectedNavigation, true);
  assert.equal(
    await panel.getByLabel('金额（新元） 1', { exact: true }).inputValue(),
    '1200.00'
  );
  const requests = [];
  await page.route('**/api/hr/project-salary-allocation', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    requests.push(body);
    if (requests.length === 1) {
      const actual = await route.fetch();
      assert.equal(actual.status(), 200);
      return route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          code: -1,
          message: 'Synthetic gateway failure',
        }),
      });
    }
    return route.continue();
  });
  await panel.getByRole('button', { name: '保存分配', exact: true }).click();
  await panel
    .getByText('结果暂未确认，请重试同一请求；此前操作可能已保存。', {
      exact: true,
    })
    .waitFor();
  const second = await page.context().newPage();
  await second.goto(target.href, {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  const recovery = second
    .locator('section')
    .filter({
      has: second.getByRole('button', { name: '项目工资分配', exact: true }),
    })
    .last();
  await recovery
    .getByText('待核实的项目归属', { exact: true })
    .waitFor({ timeout: 60000 });
  await recovery.getByRole('button', { name: '核对结果', exact: true }).click();
  await recovery.getByText('已保存。', { exact: true }).waitFor();
  assert.equal(
    await recovery.getByText('待核实的项目归属', { exact: true }).count(),
    0
  );
  await second.close();
  await panel
    .getByRole('button', { name: '重试同一请求', exact: true })
    .click();
  await panel
    .getByRole('button', { name: '分配项目', exact: true })
    .waitFor({ timeout: 60000 });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], requests[0]);
  const observed = await page.evaluate(async ({ companyId, payrollId }) => {
    const query = new URLSearchParams({ companyId, payrollId });
    const response = await fetch('/api/hr/project-salary-allocation?' + query, {
      credentials: 'same-origin',
    });
    return { status: response.status, body: await response.json() };
  }, fixture);
  assert.equal(observed.status, 200);
  assert.equal(observed.body.data.items.length, 1);
  const item = observed.body.data.items[0];
  assert.equal(item.source.amountCents, 300000);
  assert.equal(item.unallocatedCents, 130000);
  assert.deepEqual(
    item.allocations.map((x) => x.amountCents),
    [120000, 50000]
  );
  assert.equal(item.revision, 1);
  return {
    retryRequests: requests.length,
    sameRequest: true,
    fixedCents: item.source.amountCents,
    unallocatedCents: item.unallocatedCents,
    allocatedCents: item.allocations.map((x) => x.amountCents),
    revision: item.revision,
    rejectedNavigation,
    newTabReceiptConfirmed: true,
  };
}
