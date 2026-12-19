import assert from 'node:assert/strict';

import { verifySalaryWindowPicker } from './hr-project-salary-window.driver.js';

export async function verifySalaryWindowSummary(browser, f) {
  const allocation = await verifySalaryWindowPicker(browser, {
    ...f,
    screenshot: f.allocationScreenshot,
  });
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
    const legacy = await page.evaluate(async (companyId) => {
      const q = new URLSearchParams({
        companyId,
        view: 'fixed-summary',
        period: '2025-04',
      });
      const r = await fetch('/api/hr/project-salary-allocation?' + q);
      return { status: r.status, body: await r.json() };
    }, f.companyId);
    assert.equal(legacy.status, 200);
    assert.equal(legacy.body.data.fixedCents, 0);
    assert.equal(legacy.body.data.outsideScopePayrollCount, 2);
    assert.equal('representation' in legacy.body.data, false);
    await page.route('**/api/hr/project-salary-allocation?*', async (route) => {
      if (
        new URL(route.request().url()).searchParams.get('view') !==
        'fixed-summary'
      )
        return route.continue();
      const upstream = await route.fetch();
      const body = await upstream.json();
      delete body.data.representation;
      await route.fulfill({ response: upstream, json: body });
    });
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('alert').waitFor();
    assert.equal(
      await panel.getByText('$3,000.00', { exact: true }).count(),
      0
    );
    await page.unroute('**/api/hr/project-salary-allocation?*');
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByText('$3,000.00', { exact: true }).first().waitFor();
    await panel.getByText('$100.00', { exact: true }).first().waitFor();
    await panel.getByText('$2,900.00', { exact: true }).first().waitFor();
    await panel.getByText(/符合条件的常规工资窗口/).waitFor();
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: f.screenshot });
    return {
      ...allocation,
      legacySummaryExcludesWindows: true,
      missingVersionRejected: true,
      fixedCents: 300000,
      assignedCents: 10000,
      unallocatedCents: 290000,
    };
  } finally {
    await context.close();
  }
}
