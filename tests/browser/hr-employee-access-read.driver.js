import assert from 'node:assert/strict';

/** Verifies authorized read-only navigation on a synthetic tenant. */
export async function checkEmployeeAccessRead(page, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const url = new URL('/zh/hr', fixture.origin);
  url.searchParams.set('companyId', fixture.companyId);
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page
    .getByTestId('hr-sidebar-nav')
    .getByRole('button', { name: '团队与工地', exact: true })
    .click();
  const members = page.getByRole('button', { name: '团队成员', exact: true });
  if (await members.count()) await members.click();
  await page.getByText('工号登录', { exact: true }).first().waitFor();
  await page.getByLabel('公开公司代码').waitFor();
  const search = page.getByPlaceholder('搜索姓名或工号');
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/employee-access?') &&
        r.url().includes('peopleSearch=Synthetic') &&
        r.status() === 200
    ),
    search.fill('Synthetic worker'),
  ]);
  const data = (await response.json()).data;
  assert.ok(data.items.some((p) => p.fullName === 'Synthetic worker'));
  const [detail] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/employee-access?') &&
        r.url().includes('view=person') &&
        r.status() === 200
    ),
    page
      .getByRole('option', { name: /Synthetic worker/ })
      .first()
      .click(),
  ]);
  assert.equal((await detail.json()).data.format, 'employee-access-person-v2');
  if (fixture.screenshot)
    await page.screenshot({ path: fixture.screenshot, fullPage: true });
  return { summaryRead: true, searchRead: true, personRead: true };
}
