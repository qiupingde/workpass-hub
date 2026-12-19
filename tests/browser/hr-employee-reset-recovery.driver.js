import assert from 'node:assert/strict';

/** Exercises a lost reset response on an isolated synthetic employee. */
export async function checkEmployeeResetRecovery(page, fixture) {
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
  const [issued] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'issue' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '生成／发放工号', exact: true }).click(),
  ]);
  assert.ok((await issued.json()).data.initialPassword);
  await page.getByRole('button', { name: '关闭凭证展示', exact: true }).click();
  await selectPerson();
  await page.getByRole('button', { name: '重置密码', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('重置密码的原因').fill('Synthetic recovery scenario');
  let committed = false;
  await page.route('**/api/hr/employee-access', async (route) => {
    if (
      route.request().method() !== 'POST' ||
      route.request().postDataJSON()?.action !== 'reset'
    )
      return route.continue();
    const real = await route.fetch();
    assert.equal(real.status(), 200);
    assert.ok((await real.json()).data.initialPassword);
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
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'reset' &&
        r.status() === 502
    ),
    dialog.getByRole('button', { name: '重置密码', exact: true }).click(),
  ]);
  assert.equal(committed, true);
  await page.getByText('待核实的密码重置', { exact: true }).waitFor();
  const before = await page.evaluate(() =>
    Object.entries(localStorage).filter(([k]) =>
      k.startsWith('workpass.employee-reset-recovery.v1:')
    )
  );
  assert.equal(before.length, 1);
  assert.equal(JSON.stringify(before).includes(fixture.personId), false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openTeam();
  await page.getByText('待核实的密码重置', { exact: true }).waitFor();
  const [receipt] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'resetReceipt' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '核对状态', exact: true }).click(),
  ]);
  const data = (await receipt.json()).data;
  assert.equal(data.status, 'reset');
  assert.equal(data.result.personId, fixture.personId);
  assert.equal('initialPassword' in data.result, false);
  await page
    .getByText('密码无法找回；如未收到，请由授权人员再次重置。', {
      exact: true,
    })
    .waitFor();
  await page.getByRole('button', { name: '我已知悉', exact: true }).click();
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith('workpass.employee-reset-recovery.v1:')
        ).length
    ),
    0
  );
  return {
    syntheticDroppedResponseAfterCommit: true,
    markerSurvivedReload: true,
    receiptConfirmed: true,
    passwordNotReturned: true,
    acknowledgementClearedMarker: true,
  };
}
