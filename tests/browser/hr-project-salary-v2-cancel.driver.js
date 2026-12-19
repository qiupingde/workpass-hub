import assert from 'node:assert/strict';

/** Delays a synthetic save, cancels after reload, then delivers the original request. */
export async function verifyProjectSalaryCancellation(page, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const target = new URL('/zh/hr-payroll-settlement', fixture.origin);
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
  let delayed;
  await page.route('**/api/hr/project-salary-allocation', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    delayed = route.request().postDataJSON();
    assert.equal(delayed.data.recoveryVersion, 2);
    assert.ok(delayed.expectedSessionId);
    return route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ code: -1, message: 'Synthetic request delayed' }),
    });
  });
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/project-salary-allocation') &&
        r.request().method() === 'POST' &&
        r.status() === 502
    ),
    panel.getByRole('button', { name: '保存分配', exact: true }).click(),
  ]);
  assert.ok(delayed);
  await panel
    .getByRole('button', { name: '取消未确认的保存', exact: true })
    .waitFor();
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload({ waitUntil: 'domcontentloaded' });
  const recovered = page
    .locator('section')
    .filter({
      has: page.getByRole('button', { name: '项目工资分配', exact: true }),
    })
    .last();
  await recovered
    .getByText('待核实的项目归属', { exact: true })
    .waitFor({ timeout: 60000 });
  const [check] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/project-salary-receipt') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'check' &&
        r.status() === 200
    ),
    recovered.getByRole('button', { name: '核对结果', exact: true }).click(),
  ]);
  assert.equal((await check.json()).data.outcome, 'unresolved');
  const [cancel] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/hr/project-salary-receipt') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.action === 'cancel' &&
        r.status() === 200
    ),
    recovered
      .getByRole('button', { name: '取消未确认的保存', exact: true })
      .click(),
  ]);
  assert.equal((await cancel.json()).data.outcome, 'cancelled');
  await recovered
    .getByText('保存已取消；使用此编号迟到的请求不会生效。', { exact: true })
    .waitFor();
  await page.unroute('**/api/hr/project-salary-allocation');
  const late = await page.evaluate(async (body) => {
    const r = await fetch('/api/hr/project-salary-allocation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status };
  }, delayed);
  assert.equal(late.status, 409);
  const state = await page.evaluate(async ({ companyId, payrollId }) => {
    const q = new URLSearchParams({ companyId, payrollId });
    const r = await fetch('/api/hr/project-salary-allocation?' + q);
    return { status: r.status, data: (await r.json()).data };
  }, fixture);
  assert.equal(state.status, 200);
  assert.equal(state.data.items.length, 1);
  assert.equal(state.data.items[0].revision, 0);
  assert.equal(state.data.items[0].unallocatedCents, 300000);
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith('workpass.project-salary-recovery.v1:')
        ).length
    ),
    0
  );
  return {
    simulatedDelay: true,
    recoveryAfterReload: true,
    unresolvedBeforeCancel: true,
    cancelConfirmed: true,
    delayedSaveRejected: true,
    unallocatedCents: 300000,
    revision: 0,
  };
}
