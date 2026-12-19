import assert from 'node:assert/strict';

/** Separate synthetic company and local service only. */
export async function verifyCombinedWagePages(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookies.admin]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const result = {};
  try {
    await page.goto(
      `${f.origin}/zh/hr?companyId=${encodeURIComponent(f.companyId)}`,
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
    await panel.getByRole('button', { name: '分段查看', exact: true }).click();
    assert.ok((await panel.innerText()).includes('请勿直接相加作为最终总额'));
    assert.ok((await panel.innerText()).includes('各段按工资记录编号排序'));
    await panel.locator('input[type=month]').fill('2025-03');
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('table').waitFor();
    const first = await panel.innerText();
    assert.ok(first.includes('本段工资合计'));
    assert.ok(first.includes('已审核工资单: 1'));
    assert.ok(first.includes('$3,000.00') || first.includes('$20.00'));
    assert.ok(first.includes('汇总月份: 2025-03'));
    await panel.locator('input[type=month]').fill('2025-04');
    assert.equal(await panel.getByRole('table').count(), 0);
    await panel.getByText('月份已修改，请点击“查看汇总”加载该月份。').waitFor();
    await panel.locator('input[type=month]').fill('2025-03');
    await panel.getByRole('table').waitFor();
    result.editedMonthHidesPriorAmounts = true;
    await panel.screenshot({ path: f.screenshot });
    await panel.getByRole('button', { name: '下一段', exact: true }).click();
    await panel
      .getByText(first.includes('$3,000.00') ? '$20.00' : '$3,000.00', {
        exact: true,
      })
      .first()
      .waitFor();
    const second = await panel.innerText();
    assert.ok(
      second.includes(first.includes('$3,000.00') ? '$20.00' : '$3,000.00')
    );
    assert.equal(
      await panel
        .getByRole('button', { name: '下一段', exact: true })
        .isDisabled(),
      true
    );
    await panel.getByRole('button', { name: '上一段', exact: true }).click();
    await panel.getByRole('table').waitFor();
    await panel
      .getByText(first.includes('$3,000.00') ? '$3,000.00' : '$20.00', {
        exact: true,
      })
      .first()
      .waitFor();
    result.forwardAndBack = true;
    await panel.locator('select').selectOption('5');
    assert.equal(await panel.getByRole('table').count(), 0);
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByText('已审核工资单: 2', { exact: false }).waitFor();
    assert.equal(
      await panel
        .getByRole('button', { name: '下一段', exact: true })
        .isDisabled(),
      true
    );
    await panel.locator('select').selectOption('1');
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('table').waitFor();
    result.pageSizeResetsSelection = true;
    await page.route('**/api/hr/project-salary-allocation?*', async (route) => {
      if (!route.request().url().includes('view=combined-wage-summary-page'))
        return route.continue();
      const upstream = await route.fetch();
      const json = await upstream.json();
      json.data.page.nextCursor = 'invalid-cursor';
      await route.fulfill({ response: upstream, json });
    });
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('alert').waitFor();
    assert.equal(await panel.getByRole('table').count(), 0);
    result.invalidCursorRejected = true;
    await page.unroute('**/api/hr/project-salary-allocation?*');
    await panel.getByRole('button', { name: '按月查看', exact: true }).click();
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByText('$3,020.00', { exact: true }).waitFor();
    result.monthModeStillAvailable = true;
    for (const role of ['worker', 'foreign']) {
      const other = await browser.newContext();
      try {
        await other.addCookies([f.cookies[role]]);
        const url = `${f.origin}/api/hr/project-salary-allocation?companyId=${encodeURIComponent(f.companyId)}&view=combined-wage-summary-page&period=2025-03&limit=1`;
        assert.equal((await other.request.get(url)).status(), 403);
        result[`${role}Denied`] = true;
      } finally {
        await other.close();
      }
    }
    return result;
  } finally {
    await context.close();
  }
}
