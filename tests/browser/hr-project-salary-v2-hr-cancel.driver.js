import assert from 'node:assert/strict';

export async function verifyHrSalaryCancellation(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookies.hr]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  try {
    const url = new URL('/zh/hr', f.origin);
    url.searchParams.set('companyId', f.companyId);
    const open = async () => {
      await page.goto(url.href, {
        waitUntil: 'domcontentloaded',
        timeout: 90000,
      });
      await page
        .getByTestId('hr-sidebar-nav')
        .getByRole('button', { name: '工时管理', exact: true })
        .click();
      await page
        .getByRole('button', { name: '项目工资分配', exact: true })
        .click();
    };
    await open();
    await page.getByLabel('工资月份').fill('2025-03');
    await page.getByLabel('员工姓名或工号').fill('Synthetic worker');
    await page.getByRole('button', { name: '查找工资', exact: true }).click();
    await page.getByText('Synthetic worker', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: '选择', exact: true }).click();
    const toggle = page
      .getByRole('button', { name: '项目工资分配', exact: true })
      .last();
    await toggle.click();
    const salary = page.locator('section').filter({ has: toggle }).last();
    await salary.getByRole('button', { name: '分配项目', exact: true }).click();
    await salary.getByRole('button', { name: '添加项目', exact: true }).click();
    await salary
      .getByLabel('项目 1', { exact: true })
      .selectOption(f.projects[0]);
    await salary.getByLabel('金额（新元） 1', { exact: true }).fill('123.45');
    let delayed;
    await page.route('**/api/hr/project-salary-allocation', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      delayed = route.request().postDataJSON();
      assert.equal(delayed.data.recoveryVersion, 2);
      return route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ code: -1, message: 'Synthetic delay' }),
      });
    });
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/hr/project-salary-allocation') &&
          r.request().method() === 'POST' &&
          r.status() === 502
      ),
      salary.getByRole('button', { name: '保存分配', exact: true }).click(),
    ]);
    assert.ok(delayed);
    page.once('dialog', (d) => d.accept());
    await open();
    await page.getByText('待核实的项目归属', { exact: true }).waitFor();
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/hr/project-salary-receipt') &&
          r.request().method() === 'POST' &&
          r.request().postDataJSON()?.action === 'cancel' &&
          r.status() === 200
      ),
      page
        .getByRole('button', { name: '取消未确认的保存', exact: true })
        .click(),
    ]);
    assert.equal((await response.json()).data.outcome, 'cancelled');
    await page.unroute('**/api/hr/project-salary-allocation');
    const late = await page.evaluate(async (body) => {
      const r = await fetch('/api/hr/project-salary-allocation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return r.status;
    }, delayed);
    assert.equal(late, 409);
    await page.screenshot({ path: f.screenshot, fullPage: true });
    return {
      authorizedHr: true,
      simulatedDelay: true,
      cancelConfirmed: true,
      delayedSaveRejected: true,
    };
  } finally {
    await context.close();
  }
}
