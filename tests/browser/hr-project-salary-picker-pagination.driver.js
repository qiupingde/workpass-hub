import assert from 'node:assert/strict';

/** Synthetic list clones exercise the browser cursor and employee-number search, not payroll calculations. */
export async function verifyHrSalaryPickerPagination(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookie]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const observed = [];
  page.on('response', async (response) => {
    const u = new URL(response.url());
    if (
      u.pathname === '/api/hr/project-salary-allocation' &&
      u.searchParams.get('view') === 'payrolls' &&
      response.ok()
    ) {
      try {
        observed.push({
          after: u.searchParams.get('after'),
          body: await response.json(),
        });
      } catch {}
    }
  });
  try {
    const url = new URL('/zh/hr', f.origin);
    url.searchParams.set('companyId', f.companyId);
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
    await page.getByLabel('工资月份').fill('2025-03');
    await page.getByLabel('员工姓名或工号').fill('TEST-ONLY-101');
    await page.getByRole('button', { name: '查找工资', exact: true }).click();
    await page.getByRole('button', { name: '下一页', exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: '选择', exact: true }).count(),
      25
    );
    assert.equal(
      await page.getByText('TEST-ONLY-101', { exact: false }).count(),
      25
    );
    const before = observed.length;
    await page.getByRole('button', { name: '下一页', exact: true }).click();
    await page.getByRole('button', { name: '选择', exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: '下一页', exact: true }).count(),
      0
    );
    assert.equal(
      await page.getByRole('button', { name: '选择', exact: true }).count(),
      1
    );
    assert.equal(
      await page.getByText('TEST-ONLY-101', { exact: false }).count(),
      1
    );
    assert.ok(observed.length > before);
    await page.evaluate(() => {
      window.__preventSalaryNavigation = (event) => event.preventDefault();
      window.addEventListener(
        'hr:workspace-draft-navigation',
        window.__preventSalaryNavigation
      );
    });
    await page.getByRole('button', { name: '上一页', exact: true }).click();
    assert.equal(
      await page.getByRole('button', { name: '选择', exact: true }).count(),
      1
    );
    await page.evaluate(() => {
      window.removeEventListener(
        'hr:workspace-draft-navigation',
        window.__preventSalaryNavigation
      );
      delete window.__preventSalaryNavigation;
    });
    await page.getByRole('button', { name: '上一页', exact: true }).click();
    await page.getByRole('button', { name: '下一页', exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: '选择', exact: true }).count(),
      25
    );
    assert.equal(
      await page.getByRole('button', { name: '上一页', exact: true }).count(),
      0
    );
    await page.getByRole('button', { name: '下一页', exact: true }).click();
    await page.getByRole('button', { name: '上一页', exact: true }).waitFor();
    await page.screenshot({ path: f.screenshot, fullPage: true });
    await page.getByLabel('员工姓名或工号').fill('NO-SUCH-WORKER-101');
    await page.getByRole('button', { name: '查找工资', exact: true }).click();
    await page.getByText('没有符合条件的工资记录。', { exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: '选择', exact: true }).count(),
      0
    );
    assert.equal(
      await page.getByRole('button', { name: '上一页', exact: true }).count(),
      0
    );
    return {
      employeeNumberSearch: true,
      firstPageCount: 25,
      secondPageCount: 1,
      previousPage: true,
      blockedNavigationRetainedPage: true,
      noMatch: true,
    };
  } finally {
    await context.close();
  }
}
