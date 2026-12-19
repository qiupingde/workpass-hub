import assert from 'node:assert/strict';

/** Exercises a lost reset response on an isolated synthetic employee. */
export async function checkEmployeeResetCancellation(page, fixture) {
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
  let delayed;
  await page.route('**/api/hr/employee-access', async (route) => {
    if (
      route.request().method() !== 'POST' ||
      route.request().postDataJSON()?.action !== 'reset'
    )
      return route.continue();
    delayed = route.request().postDataJSON();
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ code: -1, message: 'Synthetic request delayed' }),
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
  assert.ok(delayed);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openTeam();
  await page.getByText('待核实的密码重置', { exact: true }).waitFor();
  const [unknown] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'resetReceipt' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '核对状态', exact: true }).click(),
  ]);
  assert.equal((await unknown.json()).data.status, 'unresolved');
  const [cancel] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'cancelReset' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '取消请求', exact: true }).click(),
  ]);
  assert.equal((await cancel.json()).data.status, 'cancelled');
  await page.unroute('**/api/hr/employee-access');
  const late = await page.evaluate(async (body) => {
    const r = await fetch('/api/hr/employee-access', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status };
  }, delayed);
  assert.equal(late.status, 409);
  await page
    .getByText('已取消；使用此编号迟到的请求不能重置密码。', { exact: true })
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
    simulatedDelay: true,
    unresolvedBeforeCancel: true,
    cancelConfirmed: true,
    delayedResetRejected: true,
    acknowledgementClearedMarker: true,
  };
}
