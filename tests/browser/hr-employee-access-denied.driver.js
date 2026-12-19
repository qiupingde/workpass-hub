import assert from 'node:assert/strict';

import { checkEmployeeAccessRead } from './hr-employee-access-read.driver.js';

/** Tests 403 handling with an intercepted response after a real authorized read. */
export async function checkEmployeeAccessDenied(page, fixture) {
  const baseline = await checkEmployeeAccessRead(page, fixture);
  await page.route('**/api/hr/employee-access?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('peopleSearch') === 'synthetic-denied') {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ code: -1, message: 'Synthetic access denied' }),
      });
    } else await route.continue();
  });
  const [denied] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('peopleSearch=synthetic-denied') && r.status() === 403
    ),
    page.getByRole('combobox', { name: '在职员工' }).fill('synthetic-denied'),
  ]);
  assert.equal(denied.status(), 403);
  await page
    .getByRole('alert')
    .filter({ hasText: '员工账号状态暂不可用' })
    .waitFor();
  assert.equal(
    await page.getByRole('combobox', { name: '在职员工' }).count(),
    0
  );
  assert.equal(await page.getByLabel('公开公司代码').count(), 0);
  return { ...baseline, simulated403Hidden: true };
}
