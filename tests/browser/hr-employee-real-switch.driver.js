import assert from 'node:assert/strict';

/** Uses isolated synthetic users; never writes credentials or screenshots containing them. */
export async function checkEmployeeRealSwitch(page, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const url = new URL('/zh/hr', fixture.origin);
  url.searchParams.set('companyId', fixture.companyId);
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const openTeam = async () => {
    await page
      .getByTestId('hr-sidebar-nav')
      .getByRole('button', { name: '团队与工地', exact: true })
      .click();
    const members = page.getByRole('button', { name: '团队成员', exact: true });
    if (await members.count()) await members.click();
    await page.getByText('发放员工工号', { exact: true }).waitFor();
  };
  await openTeam();
  const employee = page.getByRole('combobox', { name: '在职员工' });
  const [search] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/employee-access?') &&
        r.url().includes('peopleSearch=Synthetic') &&
        r.status() === 200
    ),
    employee.fill('Synthetic Fresh Joiner'),
  ]);
  assert.ok(
    (await search.json()).data.items.some((p) => p.id === fixture.personId)
  );
  const [detail] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('view=person') && r.status() === 200
    ),
    page.getByRole('option', { name: /Synthetic Fresh Joiner/ }).click(),
  ]);
  assert.equal((await detail.json()).data.personId, fixture.personId);
  const [issued] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().method() === 'POST' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '生成／发放工号', exact: true }).click(),
  ]);
  const payload = (await issued.json()).data;
  assert.ok(payload.initialPassword && payload.personId === fixture.personId);
  const secret = payload.initialPassword;
  await page.getByText(secret, { exact: true }).waitFor();
  await page.getByRole('button', { name: '退出登录' }).first().click();
  await page.getByText(secret, { exact: true }).waitFor({ state: 'hidden' });
  const signIn = new URL('/zh/sign-in', fixture.origin);
  signIn.searchParams.set('callbackUrl', '/hr?companyId=' + fixture.companyId);
  await page.goto(signIn.href, { waitUntil: 'domcontentloaded' });
  const other = page
    .locator('details')
    .filter({ hasText: '邮箱或其他登录方式' });
  await other.locator('summary').click();
  await other.getByLabel('邮箱', { exact: true }).fill(fixture.hrEmail);
  await other.getByLabel('密码', { exact: true }).fill(fixture.hrPassword);
  const [login] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/api/auth/sign-in/email') && r.status() === 200
    ),
    other.getByRole('button', { name: '登录', exact: true }).click(),
  ]);
  assert.equal(login.status(), 200);
  await page.waitForURL((u) => u.pathname.endsWith('/hr'), { timeout: 30000 });
  await openTeam();
  const panel = page
    .locator('section')
    .filter({ has: page.getByText('发放员工工号', { exact: true }) })
    .last();
  await panel.getByRole('combobox', { name: '在职员工' }).waitFor();
  assert.equal(await panel.getByText(secret, { exact: true }).count(), 0);
  assert.equal(
    await panel.getByText('Synthetic Fresh Joiner', { exact: true }).count(),
    0
  );
  assert.equal(
    await panel.getByRole('combobox', { name: '在职员工' }).inputValue(),
    ''
  );
  return {
    issuedOnce: true,
    signOutRemovedCredential: true,
    hrLogin: true,
    previousSelectionAbsent: true,
  };
}
