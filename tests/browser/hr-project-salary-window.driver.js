import assert from 'node:assert/strict';

/** Runs only against the separately seeded, local synthetic company. */
export async function verifySalaryWindowPicker(browser, f) {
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
    await page.getByLabel('工资月份').fill('2025-04');
    await page.getByLabel('员工姓名或工号').fill('Synthetic worker');
    await page.getByRole('button', { name: '查找工资', exact: true }).click();
    const first = page.getByText('工资期间: 2025年3月1日 – 2025年3月15日', {
      exact: true,
    });
    const second = page.getByText('工资期间: 2025年3月16日 – 2025年3月31日', {
      exact: true,
    });
    await first.waitFor();
    await second.waitFor();
    const old = await page.evaluate(async (companyId) => {
      const q = new URLSearchParams({
        companyId,
        view: 'payrolls',
        period: '2025-04',
      });
      const r = await fetch('/api/hr/project-salary-allocation?' + q);
      return { status: r.status, body: await r.json() };
    }, f.companyId);
    assert.equal(old.status, 200);
    assert.equal(old.body.data.items.length, 0);
    await first
      .locator('xpath=../..')
      .getByRole('button', { name: '选择', exact: true })
      .click();
    const toggle = page
      .getByRole('button', { name: '项目工资分配', exact: true })
      .last();
    await toggle.click();
    const salary = page.locator('section').filter({ has: toggle }).last();
    await salary
      .getByText('工资期间: 2025年3月1日 – 2025年3月15日', { exact: true })
      .waitFor();
    await salary.getByText(/符合条件的常规工资窗口/).waitFor();
    await salary.getByRole('button', { name: '分配项目', exact: true }).click();
    await salary.getByRole('button', { name: '添加项目', exact: true }).click();
    await salary
      .getByLabel('项目 1', { exact: true })
      .selectOption(f.projects[0]);
    await salary.getByLabel('金额（新元） 1', { exact: true }).fill('100.00');
    await salary.getByRole('button', { name: '保存分配', exact: true }).click();
    await salary.getByText(/Synthetic A/).waitFor();
    const actual = await page.evaluate(async ({ companyId, payrollId }) => {
      const q = new URLSearchParams({ companyId, payrollId });
      const r = await fetch('/api/hr/project-salary-allocation?' + q);
      return { status: r.status, body: await r.json() };
    }, f);
    assert.equal(actual.status, 200);
    assert.equal(actual.body.data.items[0].allocations[0].amountCents, 10000);
    assert.equal(
      actual.body.data.items[0].unallocatedCents,
      actual.body.data.items[0].source.amountCents - 10000
    );
    await salary.scrollIntoViewIfNeeded();
    await page.screenshot({ path: f.screenshot });
    return {
      twoWindowDatesVisible: true,
      legacyPickerEmpty: true,
      allocationCents: 10000,
      remainingCents: actual.body.data.items[0].unallocatedCents,
    };
  } finally {
    await context.close();
  }
}
