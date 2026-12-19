import assert from 'node:assert/strict';

/** Uses only a dedicated synthetic company and local test service. */
export async function verifyCombinedWageSummary(browser, fixture) {
  assert.equal(new URL(fixture.origin).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await ctx.addCookies([fixture.cookies.admin]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const result = {};
  try {
    await page.goto(
      `${fixture.origin}/zh/hr?companyId=${encodeURIComponent(fixture.companyId)}`,
      { waitUntil: 'domcontentloaded', timeout: 90000 }
    );
    await page
      .getByRole('button', { name: '工时管理', exact: true })
      .click({ timeout: 90000 });
    const toggle = page.getByRole('button', {
      name: '项目工资联合预览',
      exact: true,
    });
    await toggle.click();
    const panel = page.locator('section').filter({ has: toggle }).last();
    await panel.locator('input[type=month]').fill('2025-03');
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('table').waitFor();
    const text = await panel.innerText();
    for (const expected of [
      '$3,020.00',
      '$1,213.33',
      '$1,806.67',
      '$1,200.00',
      '$13.33',
      '不是完整成本',
    ])
      assert.ok(text.includes(expected), expected);
    assert.ok(text.includes('实际可处理数量还受服务器部署条件限制'));
    result.hostLimitDisplayed = true;
    await panel.screenshot({ path: fixture.screenshot });
    result.adminMixedWages = true;
    await page.evaluate(() =>
      window.dispatchEvent(new Event('hr:project-salary-changed'))
    );
    await panel
      .getByText('分配可能已变化，请重新查看汇总。', { exact: true })
      .waitFor();
    assert.equal(await panel.getByRole('table').count(), 0);
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('table').waitFor();
    result.salaryChangeRequiresRefresh = true;
    await page.evaluate(() =>
      window.dispatchEvent(new Event('hr:project-time-recovery-changed'))
    );
    await panel
      .getByText('分配可能已变化，请重新查看汇总。', { exact: true })
      .waitFor();
    assert.equal(await panel.getByRole('table').count(), 0);
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('table').waitFor();
    result.timeChangeRequiresRefresh = true;
    await page.route('**/api/hr/project-salary-allocation?*', async (route) => {
      if (!route.request().url().includes('view=combined-wage-summary'))
        return route.continue();
      const upstream = await route.fetch();
      const json = await upstream.json();
      json.data.fixedCents++;
      await route.fulfill({ response: upstream, json });
    });
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('alert').waitFor();
    assert.equal(await panel.getByRole('table').count(), 0);
    result.invalidAmountRejected = true;
    for (const role of ['worker', 'foreign']) {
      const other = await browser.newContext();
      try {
        await other.addCookies([fixture.cookies[role]]);
        const url = `${fixture.origin}/api/hr/project-salary-allocation?companyId=${encodeURIComponent(fixture.companyId)}&view=combined-wage-summary&period=2025-03`;
        assert.equal((await other.request.get(url)).status(), 403);
        result[`${role}Denied`] = true;
      } finally {
        await other.close();
      }
    }
    return result;
  } finally {
    await ctx.close();
  }
}
