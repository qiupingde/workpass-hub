import assert from 'node:assert/strict';

export async function verifyWindowWagePreview(browser, f) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookies.admin]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  try {
    for (const [payrollId, expected] of [
      [f.payrollId, 'SGD 0.01'],
      [f.secondPayrollId, 'SGD 0.00'],
    ]) {
      const url = new URL('/zh/hr-payroll-settlement', f.origin);
      url.searchParams.set('companyId', f.companyId);
      url.searchParams.set('id', payrollId);
      await page.goto(url.href, {
        waitUntil: 'domcontentloaded',
        timeout: 90000,
      });
      const toggle = page.getByRole('button', {
        name: '普通工时工资项目预览',
        exact: true,
      });
      await toggle.click({ timeout: 90000 });
      const panel = toggle.locator('..');
      await panel.getByText(/不是完整工资成本或关账结果/).waitFor();
      await panel
        .getByText(
          new RegExp(`未分配: 30 分钟 · ${expected.replace('.', '\\.')}`)
        )
        .waitFor();
      if (payrollId === f.secondPayrollId) {
        await panel.getByText(/单独计算: SGD 0\.01/).waitFor();
        await panel.getByText(/累计舍入调整: SGD -0\.01/).waitFor();
        await page.route(
          '**/api/hr/project-normal-time-readiness?*',
          async (route) => {
            const upstream = await route.fetch();
            const json = await upstream.json();
            json.data.lines[0].windowRounding.adjustmentCents = 0;
            await route.fulfill({ response: upstream, json });
          }
        );
        await panel
          .getByRole('button', { name: '重新核对', exact: true })
          .click();
        await panel.getByRole('alert').waitFor();
        assert.equal(
          await panel.getByText(/未分配: 30 分钟 · SGD 0\.00/).count(),
          0
        );
        await page.unroute('**/api/hr/project-normal-time-readiness?*');
        await panel
          .getByRole('button', { name: '重新核对', exact: true })
          .click();
        await panel.getByText(/累计舍入调整: SGD -0\.01/).waitFor();
      }
      const overtimeToggle = page.getByRole('button', {
        name: '标准加班工资项目预览',
        exact: true,
      });
      await overtimeToggle.click();
      const overtimePanel = overtimeToggle.locator('..');
      await overtimePanel
        .getByText(
          new RegExp(`未分配: 30 分钟 · ${expected.replace('.', '\\.')}`)
        )
        .waitFor();
      if (payrollId === f.secondPayrollId)
        await overtimePanel.getByText(/累计舍入调整: SGD -0\.01/).waitFor();
      await overtimePanel.scrollIntoViewIfNeeded();
      if (payrollId === f.secondPayrollId)
        await page.screenshot({ path: f.screenshot });
      const api = new URL('/api/hr/project-normal-time-readiness', f.origin);
      api.search = new URLSearchParams({
        companyId: f.companyId,
        payrollId,
        representation: 'normal_wage_v1',
      }).toString();
      assert.equal((await context.request.get(api.href)).status(), 409);
    }
    for (const role of ['finance', 'worker', 'foreign']) {
      const denied = await browser.newContext();
      try {
        await denied.addCookies([f.cookies[role]]);
        const api = new URL('/api/hr/project-normal-time-readiness', f.origin);
        api.search = new URLSearchParams({
          companyId: f.companyId,
          payrollId: f.payrollId,
          representation: 'normal_wage_windows_v2',
        }).toString();
        assert.equal((await denied.request.get(api.href)).status(), 403);
        api.searchParams.set('representation', 'overtime_wage_windows_v1');
        assert.equal((await denied.request.get(api.href)).status(), 403);
      } finally {
        await denied.close();
      }
    }
    return {
      firstWindowCents: 1,
      secondWindowCents: 0,
      totalCents: 1,
      standaloneAndAdjustmentDisplayed: true,
      inconsistentAdjustmentRejected: true,
      overtimeWindowsVerified: true,
      legacyRequestRejected: true,
      otherRolesDenied: true,
    };
  } finally {
    await context.close();
  }
}
