import assert from 'node:assert/strict';

/** HR's scoped workflow with synthetic data and a separately authorized admin. */
export async function verifyHrSalaryPicker(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const open = async (cookie) => {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 1000 },
    });
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    return { context, page };
  };
  const hr = await open(f.cookies.hr),
    admin = await open(f.cookies.admin);
  try {
    const url = new URL('/zh/hr', f.origin);
    url.searchParams.set('companyId', f.companyId);
    await hr.page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    await hr.page
      .getByTestId('hr-sidebar-nav')
      .getByRole('button', { name: '工时管理', exact: true })
      .click();
    await hr.page
      .getByRole('button', { name: '项目工资分配', exact: true })
      .click();
    await hr.page.getByLabel('工资月份').fill('2025-03');
    await hr.page.getByLabel('员工姓名或工号').fill('Synthetic worker');
    await hr.page
      .getByRole('button', { name: '查找工资', exact: true })
      .click();
    await hr.page
      .getByText('Synthetic worker', { exact: true })
      .first()
      .waitFor();
    await hr.page.getByRole('button', { name: '选择', exact: true }).click();
    const toggle = hr.page
      .getByRole('button', { name: '项目工资分配', exact: true })
      .last();
    await toggle.click();
    const salary = hr.page.locator('section').filter({ has: toggle }).last();
    await salary.getByRole('button', { name: '分配项目', exact: true }).click();
    await salary.getByRole('button', { name: '添加项目', exact: true }).click();
    await salary
      .getByLabel('项目 1', { exact: true })
      .selectOption(f.projects[0]);
    await salary.getByLabel('金额（新元） 1', { exact: true }).fill('123.45');
    await salary.getByRole('button', { name: '保存分配', exact: true }).click();
    await salary
      .getByText(/2,876\.55/)
      .first()
      .waitFor();
    await hr.page.screenshot({ path: f.screenshot, fullPage: true });
    // Revoke from an independent administrator session; the next read must clear cached rows.
    const setup = new URL('/zh/hr/setup', f.origin);
    setup.searchParams.set('companyId', f.companyId);
    await admin.page.goto(setup.href, {
      waitUntil: 'networkidle',
      timeout: 90000,
    });
    const role = admin.page
      .locator('details')
      .filter({ has: admin.page.getByText('人事', { exact: true }) })
      .first();
    await role.locator('summary').first().click();
    await role
      .getByRole('checkbox', {
        name: '管理固定工资项目分配（可查看固定工资金额）',
      })
      .uncheck();
    await role
      .getByRole('button', { name: '保存角色权限', exact: true })
      .click();
    await role.getByRole('status').waitFor();
    await hr.page
      .getByRole('button', { name: '查找工资', exact: true })
      .click();
    await hr.page
      .getByText('无法读取工资分配，请刷新或联系管理员。', { exact: true })
      .waitFor();
    assert.equal(
      await hr.page.getByText('Synthetic worker', { exact: true }).count(),
      0
    );
    return {
      searched: true,
      allocatedCents: 12345,
      unallocatedCents: 287655,
      revokedClearsResults: true,
    };
  } finally {
    await hr.context.close();
    await admin.context.close();
  }
}
