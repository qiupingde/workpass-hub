import assert from 'node:assert/strict';

/** Drops a response after the isolated server commits, then reloads and recovers. */
export async function checkEmployeeIssueRecovery(page, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const url = new URL('/zh/hr', fixture.origin);
  url.searchParams.set('companyId', fixture.companyId);
  const openTeam = async () => {
    await page
      .getByTestId('hr-sidebar-nav')
      .getByRole('button', { name: '团队与工地', exact: true })
      .click();
    const members = page.getByRole('button', { name: '团队成员', exact: true });
    if (await members.count()) await members.click();
    await page.getByText('发放员工工号', { exact: true }).waitFor();
  };
  const selectPerson = async () => {
    const box = page.getByRole('combobox', { name: '在职员工' });
    const [search] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('peopleSearch=Synthetic') && r.status() === 200
      ),
      box.fill('Synthetic Fresh Joiner'),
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
  };
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await openTeam();
  await selectPerson();
  let committed = false;
  await page.route('**/api/hr/employee-access', async (route) => {
    const data = route.request().postDataJSON();
    if (data.action !== 'issue') return route.continue();
    const real = await route.fetch();
    assert.equal(real.status(), 200);
    const body = await real.json();
    assert.ok(body.data.initialPassword);
    committed = true;
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ code: -1, message: 'Synthetic dropped response' }),
    });
  });
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().postDataJSON()?.action === 'issue' &&
        r.status() === 502
    ),
    page.getByRole('button', { name: '生成／发放工号', exact: true }).click(),
  ]);
  await page.getByText('待核实的员工账号', { exact: true }).waitFor();
  assert.equal(committed, true);
  const before = await page.evaluate(() =>
    Object.entries(localStorage).filter(([k]) =>
      k.startsWith('workpass.employee-issue-recovery.v1:')
    )
  );
  assert.equal(before.length, 1);
  assert.equal(JSON.stringify(before).includes(fixture.personId), false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openTeam();
  await page.getByText('待核实的员工账号', { exact: true }).waitFor();
  const [receipt] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().postDataJSON()?.action === 'issueReceipt' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '核对状态', exact: true }).click(),
  ]);
  const result = (await receipt.json()).data;
  assert.equal(result.status, 'issued');
  assert.equal(result.result.personId, fixture.personId);
  assert.equal('initialPassword' in result.result, false);
  await page
    .getByText('初始密码无法找回；如未收到，请由授权人员重置密码。', {
      exact: true,
    })
    .waitFor();
  await page.getByRole('button', { name: '我已知悉', exact: true }).click();
  const after = await page.evaluate(() =>
    Object.keys(localStorage).filter((k) =>
      k.startsWith('workpass.employee-issue-recovery.v1:')
    )
  );
  assert.equal(after.length, 0);
  await selectPerson();
  await page.getByRole('button', { name: '重置密码', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel('重置密码的原因')
    .fill('Synthetic lost response recovery');
  const [reset] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().postDataJSON()?.action === 'reset' &&
        r.status() === 200
    ),
    dialog.getByRole('button', { name: '重置密码', exact: true }).click(),
  ]);
  const newPassword = (await reset.json()).data.initialPassword;
  assert.ok(newPassword);
  await page.getByText(newPassword, { exact: true }).waitFor();
  return {
    simulatedDroppedResponseAfterCommit: true,
    markerSurvivedReload: true,
    receiptConfirmed: true,
    passwordNotReplayed: true,
    authorizedResetCompleted: true,
  };
}
