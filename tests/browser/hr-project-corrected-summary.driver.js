import assert from 'node:assert/strict';

import { verifySalaryWindowPicker } from './hr-project-salary-window.driver.js';

/** The correction is approved through real services between two browser sessions. */
export async function verifyCorrectedProjectSummary(browser, f) {
  const { approveCorrection, ...serializable } = f;
  await verifySalaryWindowPicker(browser, {
    ...serializable,
    screenshot: f.beforeScreenshot,
  });
  await approveCorrection();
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
    const toggle = page.getByRole('button', {
      name: '固定工资项目汇总',
      exact: true,
    });
    await toggle.click();
    const panel = page.locator('section').filter({ has: toggle }).last();
    await panel.getByLabel('汇总月份').fill('2025-04');
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByText('$1,548.39', { exact: true }).first().waitFor();
    await panel.getByText(/范围外: 1/).waitFor();
    assert.equal(await panel.getByText('$100.00', { exact: true }).count(), 0);
    await panel
      .getByRole('button', { name: '已更正工资的历史分配', exact: true })
      .click();
    await panel.getByText(/只读显示工资更正前的原分配/).waitFor();
    await panel.getByText('SGD 100.00', { exact: true }).waitFor();
    await panel.getByText('SGD 1351.61', { exact: false }).waitFor();
    await page
      .getByRole('button', { name: '项目工资分配', exact: true })
      .click();
    await page.getByLabel('工资月份').fill('2025-04');
    await page.getByLabel('员工姓名或工号').fill('Synthetic worker');
    await page.getByRole('button', { name: '查找工资', exact: true }).click();
    await page
      .getByText('工资期间: 2025年3月16日 – 2025年3月31日', { exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByText('工资期间: 2025年3月1日 – 2025年3月15日', { exact: true })
        .count(),
      0
    );
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: f.screenshot });
    for (const role of ['worker', 'foreign']) {
      const other = await browser.newContext();
      try {
        await other.addCookies([f.cookies[role]]);
        const endpoint = new URL('/api/hr/project-salary-allocation', f.origin);
        endpoint.search = new URLSearchParams({
          companyId: f.companyId,
          period: '2025-04',
          view: 'corrected-history',
        }).toString();
        assert.equal((await other.request.get(endpoint.href)).status(), 403);
      } finally {
        await other.close();
      }
    }
    return {
      realCorrectionApproved: true,
      correctedPayrollExcluded: true,
      remainingWindowCents: 154839,
      assignedCents: 0,
      outsideScopeCount: 1,
      historicalAllocationVisible: true,
      workerAndForeignTenantDenied: true,
    };
  } finally {
    await context.close();
  }
}
