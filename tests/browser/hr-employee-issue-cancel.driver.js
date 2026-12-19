import assert from 'node:assert/strict';

/** Simulate a delayed request and verify a cancellation tombstone prevents it. */
export async function checkEmployeeIssueCancellation(page, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const url = new URL('/zh/hr', fixture.origin);
  url.searchParams.set('companyId', fixture.companyId);
  const openTeam = async () => {
    await page
      .getByTestId('hr-sidebar-nav')
      .getByRole('button', { name: '团队与工地', exact: true })
      .click();
    const b = page.getByRole('button', { name: '团队成员', exact: true });
    if (await b.count()) await b.click();
    await page.getByText('发放员工工号', { exact: true }).waitFor();
  };
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await openTeam();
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
  let delayed;
  await page.route('**/api/hr/employee-access', async (route) => {
    const data = route.request().postDataJSON();
    if (data.action !== 'issue') return route.continue();
    delayed = data;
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
        r.request().postDataJSON()?.action === 'issue' &&
        r.status() === 502
    ),
    page.getByRole('button', { name: '生成／发放工号', exact: true }).click(),
  ]);
  assert.ok(delayed);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openTeam();
  await page.getByText('待核实的员工账号', { exact: true }).waitFor();
  const [unknown] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().postDataJSON()?.action === 'issueReceipt' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '核对状态', exact: true }).click(),
  ]);
  assert.equal((await unknown.json()).data.status, 'unresolved');
  await page
    .getByText('暂未找到回执，请求仍可能完成。', { exact: true })
    .waitFor();
  const [cancel] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/employee-access') &&
        r.request().postDataJSON()?.action === 'cancelIssue' &&
        r.status() === 200
    ),
    page.getByRole('button', { name: '取消未确认的请求', exact: true }).click(),
  ]);
  assert.equal((await cancel.json()).data.status, 'cancelled');
  await page.unroute('**/api/hr/employee-access');
  const late = await page.evaluate(async (body) => {
    const r = await fetch('/api/hr/employee-access', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  }, delayed);
  assert.equal(late.status, 409);
  assert.equal('data' in late.body, false);
  await page
    .getByText('请求已取消，使用该编号迟到的请求不能再创建账号。', {
      exact: true,
    })
    .waitFor();
  await page.getByRole('button', { name: '我已知悉', exact: true }).click();
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith('workpass.employee-issue-recovery.v1:')
        ).length
    ),
    0
  );
  return {
    simulatedDelay: true,
    unresolvedBeforeCancel: true,
    cancelConfirmed: true,
    delayedIssueRejected: true,
  };
}
