import assert from 'node:assert/strict';

/** Run only against an isolated synthetic company with one approved timesheet. */
export async function checkProjectTimeFilters(page, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const url = new URL('/zh/hr', fixture.origin);
  url.searchParams.set('companyId', fixture.companyId);
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page
    .getByTestId('hr-sidebar-nav')
    .getByRole('button', { name: '工时管理', exact: true })
    .click();
  const toggle = page.getByRole('button', {
    name: '项目工时汇总',
    exact: true,
  });
  await toggle.click();
  const panel = page.locator('section').filter({ has: toggle }).last();
  await panel.getByLabel('开始日期').fill('2025-03-01');
  await panel.getByLabel('结束日期').fill('2025-03-01');
  const employee = panel.getByLabel('员工姓名或工号');
  const site = panel.getByLabel('工地名称');
  await employee.fill('Synthetic worker');
  await site.fill('Quantity site A');
  const query = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/hr/project-time-quantities?') &&
          r.status() === 200
      ),
      panel.getByRole('button', { name: '查看汇总', exact: true }).click(),
    ]);
    const json = await response.json();
    return json.data;
  };
  const matched = await query();
  assert.equal(matched.sourceCount, 1);
  await panel.getByText(/已批准工时条数: 1/).waitFor();
  await employee.fill('No such employee');
  assert.equal(await panel.getByText(/已批准工时条数: 1/).count(), 0);
  const missing = await query();
  assert.equal(missing.sourceCount, 0);
  await panel.getByText(/已批准工时条数: 0/).waitFor();
  await employee.fill('Synthetic worker');
  await site.fill('No such site');
  assert.equal((await query()).sourceCount, 0);
  await site.fill('Quantity site A');
  assert.equal((await query()).sourceCount, 1);
  await panel.getByText(/已批准工时条数: 1/).waitFor();
  if (fixture.screenshot)
    await page.screenshot({ path: fixture.screenshot, fullPage: true });
  return {
    matchingCount: matched.sourceCount,
    nonexistentEmployeeCount: missing.sourceCount,
    staleResultHidden: true,
    nonexistentSiteCount: 0,
  };
}
